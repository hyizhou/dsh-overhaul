/**
 * Client half of the {{PLUGIN_NAME}} UI bundle.
 *
 * This module runs in the browser. It registers React components
 * into Harness slots and reads session data through slot props.
 *
 * Do NOT require Harness Client packages as modules — copy markup
 * and CSS from their source instead. Use only --dsw-alias-* tokens.
 */

window.__ModuleLoader__.load({
  id: '@local/{{PLUGIN_NAME}}',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Your main UI component. */
    function PluginComponent(props) {
      // Read session data through props (slot props provide selector hooks).
      // Example:
      // const session = props.sessionSelector();

      return h('div', {
        style: { padding: '8px', background: 'var(--dsw-alias-bg-surface)' },
      }, 'Plugin UI placeholder');
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // Register into a slot. Replace 'conversation.composer.dock'
        // with the actual slot name for your plugin.
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({
            name: 'conversation.composer.dock',
            id: '{{PLUGIN_ID}}',
            order: 5,
          }, PluginComponent)
        );
      },
    };
  },
});
