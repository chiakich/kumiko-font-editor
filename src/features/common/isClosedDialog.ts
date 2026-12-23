// For memo: a closed dialog shows nothing, but costs as much to render as an
// open one.
export const isClosedDialog = (
  before: { isOpen: boolean },
  after: { isOpen: boolean }
) => !before.isOpen && !after.isOpen
