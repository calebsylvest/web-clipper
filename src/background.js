// Right-click "Clip selection": opens the same popup, which sees the page's selection and
// defaults to clipping just that. Clicking the menu item grants activeTab for the tab.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "clip-selection", title: "Clip selection", contexts: ["selection"] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "clip-selection" || !tab) return;
  try {
    // Chrome 127+: the toolbar popup itself.
    await chrome.action.openPopup({ windowId: tab.windowId });
  } catch (_) {
    // Older Chrome, or no toolbar to anchor to: the popup page in a small window.
    chrome.windows.create({
      url: chrome.runtime.getURL(`popup.html?tab=${tab.id}`),
      type: "popup",
      width: 420,
      height: 560,
    });
  }
});
