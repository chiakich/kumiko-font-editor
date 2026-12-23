interface ShortcutTargetOptions {
  ignoreKumikoHiddenTextInput?: boolean
}

const isKumikoHiddenTextInput = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement &&
  target.dataset.kumikoHiddenTextInput === 'true'

const CONTROL_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

// An input that is operated with a few keys but takes no text.
export const isControlInput = (
  target: EventTarget | null
): target is HTMLInputElement =>
  target instanceof HTMLInputElement && CONTROL_INPUT_TYPES.has(target.type)

export const isTextShortcutTarget = (
  target: EventTarget | null,
  options: ShortcutTargetOptions = {}
) => {
  if (options.ignoreKumikoHiddenTextInput && isKumikoHiddenTextInput(target)) {
    return false
  }

  return (
    (target instanceof HTMLInputElement && !isControlInput(target)) ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
}

export const isGlobalShortcutBoundaryTarget = (target: EventTarget | null) => {
  if (!(target instanceof Element)) {
    return false
  }

  return Boolean(
    target.closest(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-kumiko-shortcut-boundary="true"]'
    )
  )
}

export const shouldIgnoreGlobalShortcut = (
  target: EventTarget | null,
  options: ShortcutTargetOptions = {}
) =>
  isTextShortcutTarget(target, options) ||
  isGlobalShortcutBoundaryTarget(target)
