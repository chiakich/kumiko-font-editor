<img width="1088" height="362" alt="image" src="https://github.com/user-attachments/assets/725fa628-7af8-4aaf-aae8-0950599abad8" />
<img width="1778" height="1014" alt="image" src="https://github.com/user-attachments/assets/5f75232b-dc20-41e2-b8d2-ce1dc9333f0a" />

# Kumiko Font Editor

English | [繁體中文](README.zh-TW.md)

**A brand-new, web-based font editor — currently focused on being a GitHub-centric tool for completing CJK character sets (補字).**

**Try it live → [kumiko.chiaki.ch](https://kumiko.chiaki.ch)**

Kumiko is a from-scratch, zero-install font editor that runs entirely in the browser. Today it focuses on one job: filling in missing CJK glyphs directly against a GitHub repository. Contributors load a UFO project from a repo, see which characters are missing, draw them or build them from parts the font already has, and send the changes back for a pull request — no local toolchain, no backend to run, no setup.

## Why Kumiko?

While excellent tools like [Fontra](https://github.com/googlefonts/fontra) exist, Kumiko focuses on the unique friction points of open-source CJK font development. We achieve this through four core principles:

1. **True Zero-Install Experience**: Unlike existing web-based font tools that still require setting up a local backend server, Kumiko is a pure frontend application. Contributors can open the browser, authenticate with GitHub, and start designing immediately. Zero friction means more community contributions.
2. **Modern & Sustainable Architecture**: Built entirely with React, TypeScript, and Vite. Kumiko's component-driven architecture makes it deeply customizable and highly welcoming for frontend developers to contribute.
3. **Part-Based CJK Workflow**: CJK fonts require tens of thousands of glyphs. Kumiko knows how characters are decomposed (IDS) and where their parts sit, so a radical drawn once can be reused in many characters. Outlines are copied, not linked, because the same radical is drawn slightly differently from one character to the next.
4. **Quantified Quality Suggestions**: To keep a font consistent when many people draw it, Kumiko acts as a "linter for typography". It learns the margins, size, gray value and balance of the font itself and points out the glyphs that stand out.

## Features

### Completing CJK characters

- **Coverage lists**: see which characters of a set, such as JF7000, are missing and how many are still empty, and add the missing ones in one step.
- **Unfinished characters**: empty and half-drawn characters are kept in one list that names the missing parts. The arrows in the editor go through it and come back to the ones you skipped.
- **Put in the whole character**: open an empty character and Kumiko shows it built from parts of the same font, one click away, in every master. When it is not sure, it leaves you to put in the parts one by one.
- **Find parts to reuse**: search the font for characters that share a part and put it in, fitted to the size and weight of its place. Turn that off to copy it as it was drawn.
- **Compare with another character**: show one from the same font behind your drawing, aligned as a whole or by the part they share, and step to the next with one key.
- **Radical forms**: Kumiko suggests the form that fits the position (亻 or 人) and swaps it after a preview.
- **Apply a part to many characters**: review each one before it is changed. The whole batch is one undo step.
- **Proof while drawing**: see the glyph in text, next to finished ones, while you draw it, or in a sentence of your own.
- **Quality checks**: compares margins, size, gray value, balance and shared parts with the rest of the font, on the canvas or for the whole font. Advice you disagree with can be dismissed.
- **Outline mistakes marked in place**: open contours, doubled points or contours, spikes and edges that are not quite straight are marked on the canvas while you edit, most with a one-click fix.

### AI assistant (beta)

Connect an assistant such as Claude Code over [MCP](https://modelcontextprotocol.io) and let it work on the project that is open in your browser. It can:

- find missing characters, look at glyphs and run the quality checks;
- build missing characters from parts of your own font, keeping the weight of the strokes, and repair single strokes.

To set it up, open a project in Chrome, go to **Settings → AI assistant**, download the connector and follow the steps there. You need Node.js 18 or later, and the Kumiko tab has to stay open.

Reading and adding glyphs are separate permissions, and adding is off by default. The assistant cannot replace what you have drawn, and everything it adds is marked "To review". The connector runs on your computer, but glyphs and pictures that the assistant reads are sent to the AI service you use. How it works: [docs/ai-assistant.md](docs/ai-assistant.md) (Chinese).

### Drawing and type design

- **Drawing tools**: pen, brush, knife and shapes, plus boolean operations and outline offset. Works on phones and tablets too.
- **Pen pressure**: the brush gets wider and thinner with an Apple Pencil, a Wacom or another pressure pen, and simulates it for a mouse or a finger. The outline has few points, so it is easy to edit.
- **Measure strokes and gaps**: hold `M` and point at a stroke to see how thick it is and how thick strokes usually are in this font, or at white for the width of the gap. Compare the two numbers; only gross mistakes are marked, and not all of them.
- **Trace a drawing**: drop, paste or photograph a sheet and tap a character on it. The paper is removed and the ink is placed where the glyph goes. Pictures stay in your browser.
- **Move whole strokes**: select a whole contour, then press anywhere inside it and drag. Hold Alt to drag a copy, which your other masters get too. Hold Alt with a marquee to take every contour it touches, or pick a part such as 氵 in the right-click menu. Turn it with the handle above the selection; turning again and again does not wear the shape down.
- **Lengthen a curved stroke**: select the end of a 撇 or 捺 and drag it. Both sides stretch along and keep their curve, so there are no handles to repair. Hold Alt to move only what you selected.
- **Edit only this**: lock the other contours, so you no longer catch or drag the part that is already right. One click unlocks them all.
- **Reduce points**: redraws a traced or converted outline with as few points as it needs. Corners, extremes and straight lines stay, the old outline shows behind, and a slider goes from exact to simple. Works on selected contours, or on many characters at once.
- **Round corners**: starts from the radius the rest of your font uses, previews on the canvas, and turns arcs back into sharp corners. Compatible masters change along.
- **Even spacing**: select three or more strokes and make the white between them equal in one step. A dragged stroke also snaps to where the white on both sides is the same.
- **Vertical text**: edit in a column with vertical metrics, kerning and vertical forms, and centre a character or drag its place in the column.
- **Strokes with an adjustable weight**: write a stroke in one drag, then move its centre line, change its weight or taper its ends. It starts with the weight of your font, and with round ends where your font has them. A character that is still empty is shown faintly on the canvas, and stays there while you draw.
- **Weight of a part**: when a part taken from another character looks too heavy or too light, match it to your font in one click, or type the weight of its upright and level strokes. The strokes stay where they are.
- **Overlapping strokes are joined on export**: font files get one clean outline, while the project keeps its strokes and parts apart so that you can go on editing.
- **Several masters and variable fonts**: edit axes and masters, and preview any position between them. Adding or deleting a point changes all masters, and masters that no longer match can be repaired.
- **Kerning**: pairs, groups and exceptions, for horizontal and vertical text.
- **OpenType features**: edit rules and glyph classes in a workspace of its own, with a live preview shaped by HarfBuzz. `.fea` files can be added there, and `.fea` text is edited in the font settings.

### Working together on GitHub

- **Open a repository**: load a UFO or designspace project from a public repository without signing in. Sending, pulling and switching versions need a GitHub sign-in.
- **Send and pull changes**: only what changed is committed. Conflicts are resolved glyph by glyph.
- **Comments on a glyph**: point at what needs work; comments go to GitHub with the project. Others can reply, mark them done, and list every character that still has an open comment.
- **Branches and forks**: switch versions in the app, and go on to GitHub to open the pull request.

### Files

|                    | Formats                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open               | `.ufo`, `.designspace`, `.glyphs`, `.glyphspackage`, `.ttf`, `.otf`, `.woff`, `.woff2`, or a `.zip` with one project or font                                                                |
| Export for editing | UFO (ZIP), Glyphs 2 and 3, and 4 for projects that came from it. Projects opened from a `.glyphspackage` can also be saved as one. What you did not change in a Glyphs file stays as it was |
| Export fonts       | TTF, OTF, WOFF, WOFF2, variable OTF                                                                                                                                                         |

For `.ufo`, `.glyphspackage` and `.designspace` projects, choose or drop the whole folder.

Projects are saved in your browser, so you can close the tab and go on later. The interface is available in Traditional Chinese and English, but some parts, such as quality advice and the export dialog, are still only in Chinese.

## Roadmap

Kumiko's near-term focus is the **collaborative glyph-completion workflow** — contributor experience first, editor completeness second. Highlights:

- Better characters from the AI assistant, including a look at models that generate outlines.
- GitHub sync for Glyphs projects, not only UFO.
- Server-side sessions for GitHub sign-in, replacing signed cookies.

See [docs/product-direction.md](docs/product-direction.md) for the full direction and agreed routes.

## Documentation

- **[CONTRIBUTING.md](CONTRIBUTING.md)** — set up the project, run it locally, configure environment variables, and submit changes.
- **[docs/architecture.md](docs/architecture.md)** — tech stack, state-management strategy, and project structure.
- **[docs/](docs/README.md)** — developer notes on design decisions (CJK component strategy, the AI assistant, quality checks, variable fonts, and more; mostly in Chinese).

### Relationship to Fontra

Kumiko draws on many ideas from [Fontra](https://github.com/googlefonts/fontra). The stacks differ too much for a direct fork: Fontra pairs a web UI with a Python WebSocket backend, while Kumiko stays as close as practical to a pure frontend. Parts of the canvas are still ported from Fontra; [CREDITS.md](CREDITS.md) lists them.

## License

[MIT](LICENSE) © Chiaki Chen. Third-party data and font licenses are listed in [CREDITS.md](CREDITS.md).
