/**
 * Host-only plugin: {{PLUGIN_NAME}}
 *
 * This plugin runs on the Host side only — no Client/UI rendering.
 * Use this template for tools, system-prompt contributions, event
 * listeners, and any non-visual Harness extension.
 */

/** Plugin configuration schema. Users override these in cordis.patch.yml. */
export const Config = {
  /** Describe each configurable option here. */
  // optionName: {
  //   type: 'string',
  //   default: 'default-value',
  //   description: 'What this option controls.',
  // },
};

/** Services this plugin requires. Leave empty if none. */
export const inject = [];

/**
 * Plugin activation entry point.
 *
 * @param {import('@deepseek-ai/dsh').Context} ctx  Harness context
 * @param {object} config                            Resolved config from Config schema
 */
export function apply(ctx, config) {
  // Register effects with ctx.effect() so they are cleaned up on unload.
  // Example:
  // ctx.effect(() => {
  //   const off = ctx.on('some/event', (payload) => { ... });
  //   return off;
  // });

  // Return a cleanup function (optional; ctx.effect handles it internally).
  return () => {};
}
