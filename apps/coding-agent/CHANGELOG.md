# @ji.dev/coding-agent

## 0.1.0-alpha.1

### Patch Changes

- [`4c3bf0b`](https://github.com/baoziv587/Ji/commit/4c3bf0b9f8b1a4eeea4641b74d902d89524e8897) Thanks [@baoziv587](https://github.com/baoziv587)! - `/autocompact 400k` sets where the conversation is summarized by itself, and `/autocompact default` goes back to the model's own; the service takes it at `POST /api/sessions/:id/autocompact`

- [`5feccd2`](https://github.com/baoziv587/Ji/commit/5feccd216c9cb42f6e629f81c8636fdc3c7fd46e) Thanks [@baoziv587](https://github.com/baoziv587)! - A reply runs until the agent finishes or you stop it, instead of failing after 64 steps

- [`c045f83`](https://github.com/baoziv587/Ji/commit/c045f831aae1f6bf9d11a4c45ab008ddcc5ed9f0) Thanks [@baoziv587](https://github.com/baoziv587)! - `POST /api/sessions/:id/messages` takes `images`, what the model is shown of the pictures attached: the desktop app sends big ones at most 1024 pixels wide and 8000 tall, in proportion, and their files stay as they are

- [`c045f83`](https://github.com/baoziv587/Ji/commit/c045f831aae1f6bf9d11a4c45ab008ddcc5ed9f0) Thanks [@baoziv587](https://github.com/baoziv587)! - `ji app` opens `Ji.app`, the desktop app's new name

- [`c0bbf3a`](https://github.com/baoziv587/Ji/commit/c0bbf3ab93811eff836d8ebfc6fed441ec8542fb) Thanks [@baoziv587](https://github.com/baoziv587)! - pi-ai 1.12 and its newer model catalog, and DeepSeek V4.1 Flash on OpenRouter's ultrafast endpoint: `openrouter/deepseek/deepseek-v4.1-flash-1214:ultrafast`, and the same for `1017`
- Updated dependencies [[`c0bbf3a`](https://github.com/baoziv587/Ji/commit/c0bbf3ab93811eff836d8ebfc6fed441ec8542fb)]:
  - @ji.dev/llm@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- [`6c6f382`](https://github.com/baoziv587/Ji/commit/6c6f3820fc81b5e9fafb9649a72cd8da79540c63) Thanks [@baoziv587](https://github.com/baoziv587)! - First release

### Patch Changes

- Updated dependencies [[`6c6f382`](https://github.com/baoziv587/Ji/commit/6c6f3820fc81b5e9fafb9649a72cd8da79540c63)]:
  - @ji.dev/llm@0.1.0-alpha.0
  - @ji.dev/plugin-auth@0.1.0-alpha.0
  - @ji.dev/plugin-choices@0.1.0-alpha.0
  - @ji.dev/plugin-compaction@0.1.0-alpha.0
  - @ji.dev/plugin-files@0.1.0-alpha.0
  - @ji.dev/plugin-jsonl@0.1.0-alpha.0
  - @ji.dev/plugin-shell@0.1.0-alpha.0
  - @ji.dev/plugin-skills@0.1.0-alpha.0
  - @ji.dev/plugin-truncate-tool-results@0.1.0-alpha.0
  - @ji.dev/tui@0.1.0-alpha.0
  - @ji.dev/utils@0.1.0-alpha.0
