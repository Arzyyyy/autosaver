import {
    chat,
    chat_metadata,
    eventSource,
    event_types,
    saveSettingsDebounced,
    setExtensionPrompt,
    extension_prompt_types,
    extension_prompt_roles,
    generateQuietPrompt,
} from '../../../../script.js';
import {
    extension_settings,
    saveMetadataDebounced,
} from '../../../extensions.js';

const MODULE_NAME = 'rolling_memory';

const defaultSettings = {
    autoCompile: true,
    interval: 15,
    depth: 3,
};

// Флаг защиты от параллельного запуска нескольких компиляций
let isCompiling = false;

/**
 * Инициализация глобальных настроек расширения
 */
function loadSettings() {
    extension_settings[MODULE_NAME] = extension_settings[MODULE_NAME] || {};
    for (const [key, value] of Object.entries(defaultSettings)) {
        if (extension_settings[MODULE_NAME][key] === undefined) {
            extension_settings[MODULE_NAME][key] = value;
        }
    }
}

/**
 * Возвращает (и при необходимости инициализирует) объект памяти текущего чата
 */
function getChatMemory() {
    if (!chat_metadata[MODULE_NAME] || typeof chat_metadata[MODULE_NAME] !== 'object') {
        chat_metadata[MODULE_NAME] = {
            summary: '',
            lastIndex: 0,
        };
    }

    if (typeof chat_metadata[MODULE_NAME].summary !== 'string') {
        chat_metadata[MODULE_NAME].summary = '';
    }
    if (typeof chat_metadata[MODULE_NAME].lastIndex !== 'number') {
        chat_metadata[MODULE_NAME].lastIndex = 0;
    }

    // Если чат был укорочен (удалены сообщения), корректируем lastIndex
    if (Array.isArray(chat) && chat_metadata[MODULE_NAME].lastIndex > chat.length) {
        chat_metadata[MODULE_NAME].lastIndex = chat.length;
    }

    return chat_metadata[MODULE_NAME];
}

/**
 * Обновляет инъекцию сводки памяти в промпт генерации
 */
function updateExtensionPrompt() {
    const settings = extension_settings[MODULE_NAME];
    const memory = getChatMemory();
    const summary = memory.summary.trim();

    if (!summary) {
        setExtensionPrompt(MODULE_NAME, '', extension_prompt_types.IN_CHAT, 0);
        return;
    }

    const depth = Math.max(0, Number(settings.depth) || 0);
    const wrappedPrompt = `<memory_summary>\n${summary}\n</memory_summary>`;  setExtensionPrompt( MODULE_NAME, wrappedPrompt, extension_prompt_types.IN_CHAT, depth, false, extension_prompt_roles.SYSTEM ); }  /** * Обновляет UI панели: содержимое textarea и счетчик до следующей компиляции */ function refreshUI() { const settings = extension_settings[MODULE_NAME]; const memory = getChatMemory();  const textarea = document.getElementById('rmc_summary'); if (textarea && document.activeElement !== textarea) { textarea.value = memory.summary; }  const counterEl = document.getElementById('rmc_counter'); if (counterEl) { const totalMessages = Array.isArray(chat) ? chat.length : 0; const unprocessed = Math.max(0, totalMessages - memory.lastIndex); const interval = Math.max(1, Number(settings.interval) \vert{}\vert{} 15); const remaining = Math.max(0, interval - unprocessed);  counterEl.textContent = `Необработано: ${unprocessed} / ${interval} (осталось: ${remaining})`;
    }
}

/**
 * Собирает текст необработанных сообщений, исключая системные
 */
function collectNewMessagesText(fromIndex, toIndex) {
    if (!Array.isArray(chat) || fromIndex >= toIndex) return '';

    const lines = [];
    for (let i = fromIndex; i < toIndex; i++) {
        const msg = chat[i];
        if (!msg || msg.is_system) continue;

        const speaker = msg.name || (msg.is_user ? 'User' : 'Character');
        const text = (msg.mes || '').trim();
        if (text) {
            lines.push(`${speaker}:${text}`);
        }
    }

    return lines.join('\n\n');
}

/**
 * Выполняет компиляцию/обновление сводки памяти через generateQuietPrompt
 */
async function compileMemory({ manual = false } = {}) {
    if (isCompiling) {
        if (manual) {
            toastr.info('Компиляция памяти уже выполняется...');
        }
        return;
    }

    if (!Array.isArray(chat) || chat.length === 0) {
        if (manual) {
            toastr.warning('В текущем чате нет сообщений для компиляции.');
        }
        return;
    }

    const memory = getChatMemory();
    const startIndex = memory.lastIndex;
    const endIndex = chat.length;

    if (startIndex >= endIndex) {
        if (manual) {
            toastr.info('Нет новых сообщений с момента последней компиляции.');
        }
        return;
    }

    const newMessagesBlock = collectNewMessagesText(startIndex, endIndex);

    // Если в диапазоне были только скрытые системные сообщения — просто сдвигаем индекс
    if (!newMessagesBlock) {
        memory.lastIndex = endIndex;
        saveMetadataDebounced();
        refreshUI();
        if (manual) {
            toastr.info('Новых несистемных сообщений не найдено.');
        }
        return;
    }

    const currentSummary = memory.summary.trim() || '(Сводка пока пуста)';
    const instruction =
        'Обнови краткую сводку событий ролевой игры. Сохрани ключевые факты, имена, локации, инвентарь и текущие цели. ' +
        'Убери воду и художественные описания. Верни только обновленный структурированный список фактов.';

    const quietPrompt = [
        instruction,
        '',
        '=== ТЕКУЩАЯ СВОДКА ===',
        currentSummary,
        '',
        '=== НОВЫЕ СООБЩЕНИЯ ===',
        newMessagesBlock,
    ].join('\n');

    isCompiling = true;
    const compileBtn = document.getElementById('rmc_compile_now');
    if (compileBtn) {
        compileBtn.disabled = true;
        compileBtn.classList.add('rmc-loading');
    }

    try {
        const result = await generateQuietPrompt(quietPrompt, false, false);

        if (result && typeof result === 'string' && result.trim()) {
            memory.summary = result.trim();
            memory.lastIndex = endIndex;

            saveMetadataDebounced();
            updateExtensionPrompt();

            const textarea = document.getElementById('rmc_summary');
            if (textarea) {
                textarea.value = memory.summary;
            }
            refreshUI();

            toastr.success('Память обновлена');
        } else if (manual) {
            toastr.warning('Модель вернула пустой ответ при компиляции памяти.');
        }
    } catch (error) {
        console.error('[Rolling Memory Compiler] Ошибка при компиляции памяти:', error);
        toastr.error('Не удалось обновить сводку памяти.');
    } finally {
        isCompiling = false;
        if (compileBtn) {
            compileBtn.disabled = false;
            compileBtn.classList.remove('rmc-loading');
        }
    }
}

/**
 * Создание панели настроек и просмотра памяти в #extensions_settings
 */
function initUI() {
    const container = document.getElementById('extensions_settings');
    if (!container || document.getElementById('rmc-settings-container')) return;

    const settings = extension_settings[MODULE_NAME];

    const wrapper = document.createElement('div');
    wrapper.id = 'rmc-settings-container';
    wrapper.className = 'extension_container';
    wrapper.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Rolling Memory Compiler</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="checkbox_label" for="rmc_auto_compile">
                    <input id="rmc_auto_compile" type="checkbox" ${settings.autoCompile ? 'checked' : ''} />
                    <span>Авто-компиляция памяти</span>
                </label>

                <div class="rmc-grid-row">
                    <div class="rmc-field">
                        <label for="rmc_interval">Интервал (каждые N сообщений)</label>
                        <input id="rmc_interval" type="number" class="text_pole" min="1" max="500" step="1" value="${settings.interval}" />
                    </div>
                    <div class="rmc-field">
                        <label for="rmc_depth">Глубина инъекции (Depth)</label>
                        <input id="rmc_depth" type="number" class="text_pole" min="0" max="100" step="1" value="${settings.depth}" />
                    </div>
                </div>

                <div class="rmc-actions-row">
                    <button id="rmc_compile_now" class="menu_button menu_button_icon" type="button">
                        <i class="fa-solid fa-brain"></i>
                        <span>Скомпилировать сейчас</span>
                    </button>
                    <span id="rmc_counter" class="rmc-counter">Необработано: 0 / ${settings.interval}</span>
                </div>

                <div class="rmc-field rmc-summary-block">
                    <label for="rmc_summary">Текущая сводка памяти (редактируемая):</label>
                    <textarea id="rmc_summary" class="
