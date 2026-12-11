# DSH Plugin Development Framework

A reusable scaffold for building DeepSeek Harness (DSH) plugin bundles.

## Quick Start

### 1. Choose a template

| Template | Use case | Files |
|----------|----------|-------|
| `templates/host/` | Tools, system-prompt, event listeners — no UI | package.json, cordis.patch.yml, index.js, locale/, icon.svg, docs/ |
| `templates/ui/` | Browser UI components rendered in slots | All host files + client.js |
| `templates/mcp/` | Connect an external MCP server | package.json, cordis.patch.yml, locale/, icon.svg, docs/ |

### 2. Copy and customize

```bash
# Example: create a new Host-only plugin
cp -r templates/host/ my-plugin/
cd my-plugin

# Replace placeholders:
#   {{PLUGIN_NAME}}       → your-plugin-name
#   {{PLUGIN_ID}}         → your-plugin-id
#   {{PLUGIN_TITLE}}      → Plugin Title (English)
#   {{PLUGIN_DESCRIPTION}} → Plugin description (English)
#   {{PLUGIN_TITLE_ZH}}   → 插件标题 (中文)
#   {{PLUGIN_DESCRIPTION_ZH}} → 插件描述 (中文)
#   {{MCP_SERVER_NAME}}   → server name (MCP only)
#   {{MCP_SERVER_URL}}    → server URL (MCP only)
```

### 3. Validate

```bash
node scripts/validate.js my-plugin/
```

Fix any errors before installing.

### 4. Install

```bash
# Via plugin_manager tool:
# action: install_bundle, target: <absolute path to my-plugin/>
```

Or in the DSH Web GUI: **Plugins** → **Add plugin** → select the directory.

### 5. Verify

After installation:
- Check the plugin row appears in **Plugins** with the correct title and icon
- Open a new session and exercise the plugin's capability
- For UI plugins, verify the component renders in the correct slot

## File Reference

### package.json

```jsonc
{
  "name": "@local/my-plugin",          // unique package name
  "version": "1.0.0",
  "private": true,                      // local bundles should be private
  "type": "module",                     // required for ESM
  "exports": {                          // what the bundle exposes
    ".": "./index.js",                  // Host entry (Host/UI bundles)
    "./client": "./client.js",          // Client entry (UI bundles only)
    "./locale/*.json": "./locale/*.json", // locale resources
    "./icon": "./icon.svg"              // plugin icon
  },
  "files": [                            // files included in the bundle
    "index.js",
    "client.js",                        // omit for Host-only bundles
    "cordis.patch.yml",
    "locale/*.json",
    "docs",
    "icon.svg"
  ],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {                         // UI bundles only
      "platform": "web",
      "immediately": true,
      "inject": ["@deepseek-ai/dsh-client-ui-conversation"]
    }
  }
}
```

### cordis.patch.yml

```yaml
- insert:
    - id: my-plugin          # unique row id in the Loader
      name: '@local/my-plugin'  // must match package.json "name"
      config: {}             // user-overridable config (validated by Config schema)
```

### index.js (Host entry)

```js
export const Config = {
  // optionName: { type: 'string', default: 'value', description: '...' }
};

export const inject = [];  // services this plugin requires

export function apply(ctx, config) {
  // Register effects with ctx.effect() for automatic cleanup
  ctx.effect(() => {
    const off = ctx.on('some/event', handler);
    return off;
  });
  return () => {};  // optional cleanup
}
```

### client.js (UI entry)

```js
window.__ModuleLoader__.load({
  id: '@local/my-plugin',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    function PluginComponent(props) {
      return h('div', { /* ... */ }, 'content');
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('slot.name', () =>
          ctx.slots.register({
            name: 'slot.name',
            id: 'my-plugin',
            order: 5,
          }, PluginComponent)
        );
      },
    };
  },
});
```

### locale/en.json & locale/zh.json

```json
{
  "meta": {
    "title": "Plugin Title",
    "description": "What this plugin does.",
    "detail": "docs/DETAIL.md"
  }
}
```

### icon.svg

- Must be SVG, PNG, JPEG, or WebP
- Maximum 256 KiB
- Must stay inside the package directory

### docs/DETAIL.md

Markdown document shown in the Plugin Manager detail page.

## Best Practices

- **Use the weakest extension point that suffices** — from weakest to strongest:
  `ctx.tools.restrict()` → `ctx.tools.guard()` → waterfall listeners → `system-prompt/assemble`
- **Register effects with `ctx.effect()`** so they are cleaned up on plugin unload
- **Put tunable values in `Config`** so users override them in `cordis.patch.yml`
- **Don't require Harness Client packages as modules** — copy markup/CSS from their source
- **Style with `--dsw-alias-*` tokens** for theme consistency
- **Don't append session events with new types** — derive state from existing events
- **Keep projection state plain JSON** and bump `stateVersion` when semantics change

## Validation Checklist

Before installing, ensure:

- [ ] `package.json` has `name`, `version`, `type: "module"`, `dsh.bundle.patch`
- [ ] `cordis.patch.yml` has `- insert:` with `id` and `name`
- [ ] `locale/en.json` has `meta.title`, `meta.description`
- [ ] `locale/zh.json` has `meta.title`, `meta.description`
- [ ] `icon.svg` exists and is under 256 KiB
- [ ] `docs/DETAIL.md` exists (or `meta.detail` is omitted)
- [ ] No `{{PLACEHOLDER}}` tokens remain in any file
- [ ] `node scripts/validate.js <dir>` passes with 0 errors

## Directory Structure

```
dsh_oh/
├── AGENTS.md              # project instructions
├── README.md              # this file
├── templates/
│   ├── host/              # Host-only bundle template
│   │   ├── package.json
│   │   ├── cordis.patch.yml
│   │   ├── index.js
│   │   ├── locale/
│   │   │   ├── en.json
│   │   │   └── zh.json
│   │   ├── docs/
│   │   │   └── DETAIL.md
│   │   └── icon.svg
│   ├── ui/                # UI/Client bundle template
│   │   ├── (same as host + client.js)
│   │   └── ...
│   └── mcp/               # MCP bundle template
│       ├── package.json
│       ├── cordis.patch.yml
│       ├── locale/
│       │   ├── en.json
│       │   └── zh.json
│       ├── docs/
│       │   └── DETAIL.md
│       └── icon.svg
└── scripts/
    └── validate.js        # pre-install validation
```
