# 釘選存在 Library 裡，「最近」用 manifest 的 updated_at

釘選寫進 Library 內的 `.marten/pins.json`。「最近」不維護自己的清單，直接依 manifest 的 `updated_at` 排序。

## Consequences

- **兩個主要導航入口都不依賴易失的本機儲存。** ADR-0002 把釘選與「最近」提升成主要導航，而 iOS Safari 對未安裝成 PWA 的網站有「七天未使用即清除 script 可寫儲存」的策略。釘選是使用者手動累積的資產，不應該隨瀏覽器儲存一起蒸發。
- **`.marten/` 在兩邊都是隱形的。** 這個 app 依 dotfile 通則隱藏它，Obsidian 也隱藏 dotfolder，因此不需要為它寫任何特例。
- **「最近」是免費且跨裝置的。** `updated_at` 直接來自 manifest，不需要額外請求，而且會反映在桌面 Obsidian 上做的修改——早上在電腦改的那篇，下午拿手機起來就在最上面。純本機的「最近開啟」做不到這件事。
- 這代表 app 會往使用者的 vault 寫入非 Note 的資料。這是刻意的，但也是唯一一處；其他狀態都留在本機。
- 「最近」的語義是**最近被修改**，不是最近被開啟。純閱讀不會改變排序。
