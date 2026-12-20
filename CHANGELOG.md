# Changelog

## [0.2.0](https://github.com/d3hl/small-dot/compare/v0.1.1...v0.2.0) (2026-12-20)


### Features

* **plugin:** add env and config file fallback for headless hosts ([bb9afc3](https://github.com/d3hl/small-dot/commit/bb9afc39f102df140651504435a41aa6ed9c9166))

## [0.1.1](https://github.com/d3hl/small-dot/compare/v0.1.0...v0.1.1) (2026-12-20)


### Bug Fixes

* **ci:** match checksum names to release downloads ([4deb918](https://github.com/d3hl/small-dot/commit/4deb918907c4a4cb189bd316aa1158dd80c9df3c))
* **ci:** stage Windows installers for release upload ([2d4b9af](https://github.com/d3hl/small-dot/commit/2d4b9af2a171e30186cdc0ed9e597eddb43abc95))
* **ci:** support rebuilding installers for an existing release tag ([eaa6a4d](https://github.com/d3hl/small-dot/commit/eaa6a4df9a9a4659fd2a8942b1c89a549fe83cab))

## 0.1.0 (2026-12-20)


### Features

* **D3S-268:** walking skeleton across protocol, orca-plugin, bridge, and desktop ([86dbeca](https://github.com/d3hl/small-dot/commit/86dbeca24adb9d2b237a496938330315f3a82d34))
* **D3S-269:** prioritized Alert queue, auto-collapse, and ambient Dot status cues ([4cd5879](https://github.com/d3hl/small-dot/commit/4cd5879b61045d7fc064e1f79ad06cd45bc345c0))
* **D3S-270:** WebSocket bridge, interactive replies, and jump-to-Orca in Card ([e1430fc](https://github.com/d3hl/small-dot/commit/e1430fcdd91a8c00efa5259e37659f6f27e8d71d))
* **D3S-271:** add top-edge magnetic drag, multi-monitor snapping, placement persistence, and WS_EX_NOACTIVATE overlay ([866c865](https://github.com/d3hl/small-dot/commit/866c8655988a4a3d053350e7604385ea0903ae55))
* **D3S-272:** add Windows CI packaging workflow, Tauri icons/bundle config, and smoke checklist ([661a865](https://github.com/d3hl/small-dot/commit/661a865e9f378aec8f8cdafe7d4d658b8c2a6387))
* **D3S-273:** Orca bridge plugin live alerts, transcript choice extraction, and reply routing ([b507b87](https://github.com/d3hl/small-dot/commit/b507b870aca6e23546ff9975689580138d6cf501))
* **D3S-274:** configurable global hotkeys for quick choices, dismiss, and inline reply ([60f249b](https://github.com/d3hl/small-dot/commit/60f249b0ca6852252f947efada0bcd9a8f2b1138))
* **D3S-275:** bridge bearer auth, system tray, and pairing settings UI ([99e1e60](https://github.com/d3hl/small-dot/commit/99e1e603499c34964b1b398900b1737cf6249e82))
* **D3S-276:** audio chime, Do Not Disturb, and full-screen app suppression ([6a11f1b](https://github.com/d3hl/small-dot/commit/6a11f1bf31adfbcc19778a42effba3d682ed3f6e))


### Bug Fixes

* **ci:** ensure Get-ChildItem results are arrays in Windows artifact verification ([1d2d656](https://github.com/d3hl/small-dot/commit/1d2d6566519658745805b7cd59bd548213ab2690))
* **d3s-267:** address code review spec and standards findings ([701dc7f](https://github.com/d3hl/small-dot/commit/701dc7f81c5dcde02b0ea23bc25dd99385ba9a4b))
* **deps:** update Zod and Vitest to address security alerts ([20ef949](https://github.com/d3hl/small-dot/commit/20ef94951205fb92828c24a97414114f8fa0b4bd))
* **desktop:** resolve clippy warnings in win32_overlay ([4b9d252](https://github.com/d3hl/small-dot/commit/4b9d252a285c8f99da0fe61acd4e87b47bef0e46))
* **desktop:** resolve Windows smoke test bugs (fullscreen detection, DPI drag, context menu) ([54b5e70](https://github.com/d3hl/small-dot/commit/54b5e7054f8948b5f9b2a00d948bc841b12abebf))
* **desktop:** resolve Windows smoke test bugs (fullscreen detection, DPI drag, context menu) ([fa0164b](https://github.com/d3hl/small-dot/commit/fa0164b382ef8831ddd95508974193617ad52bb0))
