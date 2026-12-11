/**
 * Host half of the {{PLUGIN_NAME}} UI bundle.
 * The Client module (client.js) owns all rendering.
 *
 * Use this file for Host-side logic that the Client needs to call,
 * such as configuration, session queries, or service registration.
 */

/** Plugin configuration schema. */
export const Config = {
  // optionName: {
  //   type: 'string',
  //   default: 'default-value',
  //   description: 'What this option controls.',
  // },
};

/** Services this plugin requires on the Host. */
export const inject = [];

/**
 * Plugin activation entry point.
 *
 * @param {import('@deepseek-ai/dsh').Context} ctx  Harness context
 * @param {object} config                            Resolved config
 */
export function apply(ctx, config) {
  // Host-side setup: register services, expose data to Client, etc.
  // Example:
  // ctx.effect(() => {
  //   const off = ctx.on('some/event', handler);
  //   return off;
  // });

  return () => {};
}
