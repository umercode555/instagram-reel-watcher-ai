// Opens the side panel from the toolbar button and adds "Save to Companion" to the right-click menu.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.create({ id: 'save-page', title: 'Save this page to Companion', contexts: ['page'] });
  chrome.contextMenus.create({ id: 'save-selection', title: 'Save selected text to Companion', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'save-link', title: 'Save this link to Companion', contexts: ['link', 'video'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  let pending;
  if (info.menuItemId === 'save-link') pending = { url: info.linkUrl || info.srcUrl || info.pageUrl, title: '' };
  else if (info.menuItemId === 'save-selection') pending = { url: info.pageUrl, title: tab && tab.title, selection: info.selectionText || '' };
  else {
    let text = '';
    try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.body.innerText.slice(0, 40000) }); text = r.result; } catch (e) {}
    pending = { url: info.pageUrl, title: tab && tab.title, text };
  }
  await chrome.storage.local.set({ pending });
  try { await chrome.sidePanel.open({ tabId: tab.id }); } catch (e) {}
});
