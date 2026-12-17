# Easel

A free keyframe easing panel for Adobe After Effects.

<p align="center">
  <img src="docs/easel-panel-0.9.1.png" alt="Easel panel with the speed graph, influence controls and presets" width="380" align="top">
  <img src="docs/easel-settings-0.10.0.png" alt="Easel settings" width="380" align="top">
</p>

## What it does

- **Curve graph:** drag the handles to shape the ease, and double-click the graph to apply it to the selected keyframes. The Speed / Value switch in the corner changes the view (the value graph also allows overshoot).
- **Influence:** type the out and in values, or drag the slider. The middle handle changes both together.
- **Applies as you go:** graph, slider and number changes go straight to the selected keyframes when you release.
- **Keyframe types:** Auto Bezier, Linear and Hold. The arrow buttons next to the numbers apply only the outgoing or incoming side of the graph's ease.
- **Presets:** save your own with **+**, click to apply, drag to reorder, right-click to rename, update or delete. You can also set clicks to only load a preset, then double-click to apply. Export and import them as a file.
- **Toolbar** under the presets:
  - **Copy / Paste** an ease from one set of keyframes to another.
  - **Clone** the selected keyframes to the playhead (the copies get selected). Alt+click selects originals and copies; Shift+click makes a reversed clone that plays backwards.
  - **Mirror** the curve, and **Reset** keyframes to Linear.
  - **Settings** on the right: Darkest, Dark or Light appearance, accent color, preset icon size, and more.
- **Update check:** a red dot on Settings when a new version is out.

## Install

1. Download the latest `Easel-x.x.x.zxp` from the [Releases](../../releases) page.
2. Install it with the free [ZXP Installer by aescripts](https://aescripts.com/learn/zxp-installer/).
3. Restart After Effects and open **Window > Extensions > Easel**.

Requires After Effects 2022 or later. Tested on After Effects 2026 for Windows and macOS.

## Update

Download the new `.zxp` from Releases and install it the same way. Your presets and settings are kept, because Easel saves them outside the panel:

- Windows: `%APPDATA%\Easel\`
- macOS: `~/Library/Application Support/Easel/`

## Building it yourself

1. Download Adobe's `ZXPSignCmd.exe` from [Adobe-CEP/CEP-Resources](https://github.com/Adobe-CEP/CEP-Resources/tree/master/ZXPSignCMD) and put it in a `tools` folder next to this README.
2. Run `build.ps1` in PowerShell. The first run creates a self-signed certificate in `signing\` (keep that folder private and reuse it for every release).
3. The signed package lands in `dist\`.

For development, `install.ps1` links this folder into After Effects' extensions folder. That needs [CEP debug mode](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md#debugging-unsigned-extensions) turned on.

## License

MIT. See [LICENSE](LICENSE).
