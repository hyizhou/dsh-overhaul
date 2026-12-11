/**
 * Skill Manager — Client side
 *
 * Registers a "Skills" button in the sidebar footer, and opens a
 * management overlay panel when clicked. The panel lists skills from
 * both directories and supports add/delete via HTTP routes registered
 * by the Host half.
 */

window.__ModuleLoader__.load({
  id: '@local/skill-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;

    // ── API helpers ───────────────────────────────────────────────

    const API = {
      async list() {
        const res = await fetch('/skill-manager/list');
        return res.json();
      },
      async add(directory, name, description, body) {
        const res = await fetch('/skill-manager/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ directory, name, description, body }),
        });
        return res.json();
      },
      async delete(directory, name) {
        const res = await fetch('/skill-manager/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ directory, name }),
        });
        return res.json();
      },
    };

    // ── Styles ────────────────────────────────────────────────────

    const styles = {
      overlay: {
        position: 'fixed',
        top: '0',
        left: '0',
        right: '0',
        bottom: '0',
        background: 'rgba(0,0,0,0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: '9999',
      },
      panel: {
        background: 'var(--dsw-alias-bg-overlay)',
        borderRadius: '12px',
        width: '640px',
        maxWidth: '90vw',
        maxHeight: '80vh',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: '0 8px 32px rgba(0,0,0,0.2)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '16px 20px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
      },
      title: {
        fontSize: '18px',
        fontWeight: '600',
        color: 'var(--dsw-alias-label-primary)',
        margin: '0',
      },
      closeBtn: {
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        fontSize: '20px',
        color: 'var(--dsw-alias-label-secondary)',
        padding: '4px 8px',
        borderRadius: '6px',
      },
      body: {
        flex: '1',
        overflowY: 'auto',
        padding: '16px 20px',
      },
      section: {
        marginBottom: '20px',
      },
      sectionTitle: {
        fontSize: '14px',
        fontWeight: '600',
        color: 'var(--dsw-alias-label-secondary)',
        marginBottom: '8px',
        textTransform: 'uppercase',
        letterSpacing: '0.5px',
      },
      skillItem: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 12px',
        borderRadius: '8px',
        marginBottom: '4px',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      skillInfo: {
        flex: '1',
        minWidth: '0',
      },
      skillName: {
        fontSize: '14px',
        fontWeight: '500',
        color: 'var(--dsw-alias-label-primary)',
        marginBottom: '2px',
      },
      skillDesc: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      deleteBtn: {
        background: 'none',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '6px',
        padding: '4px 10px',
        cursor: 'pointer',
        fontSize: '12px',
        color: 'var(--dsw-alias-state-error-primary)',
        whiteSpace: 'nowrap',
        marginLeft: '8px',
      },
      addForm: {
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        padding: '16px 20px',
      },
      formTitle: {
        fontSize: '14px',
        fontWeight: '600',
        color: 'var(--dsw-alias-label-primary)',
        marginBottom: '12px',
      },
      formRow: {
        display: 'flex',
        gap: '8px',
        marginBottom: '8px',
      },
      input: {
        flex: '1',
        padding: '8px 10px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        outline: 'none',
      },
      textarea: {
        width: '100%',
        padding: '8px 10px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        minHeight: '80px',
        resize: 'vertical',
        fontFamily: 'inherit',
        outline: 'none',
        boxSizing: 'border-box',
      },
      addBtn: {
        padding: '8px 20px',
        borderRadius: '6px',
        border: 'none',
        background: 'var(--dsw-alias-brand-primary)',
        color: '#fff',
        fontSize: '13px',
        fontWeight: '500',
        cursor: 'pointer',
      },
      empty: {
        fontSize: '13px',
        color: 'var(--dsw-alias-label-secondary)',
        padding: '8px 12px',
        fontStyle: 'italic',
      },
      toast: {
        position: 'fixed',
        bottom: '24px',
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '8px 16px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        zIndex: '10000',
        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
      },
    };

    // ── Sidebar button ─────────────────────────────────────────────

    function SidebarButton({ onClick }) {
      return h('button', {
        id: 'skill-manager-entry',
        onClick,
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 10px',
          borderRadius: '6px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-1)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '13px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      },
        h('svg', { width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none' },
          h('path', { d: 'M8 1.5L2.5 4v4.5c0 3 2.2 5.5 5.5 6.5 3.3-1 5.5-3.5 5.5-6.5V4L8 1.5z', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none' })
        ),
        'Skills'
      );
    }

    // ── Overlay panel ──────────────────────────────────────────────

    function SkillPanel({ onClose }) {
      const [skills, setSkills] = useState([]);
      const [loading, setLoading] = useState(true);
      const [toast, setToast] = useState(null);

      // Add form state
      const [addDir, setAddDir] = useState('dsh');
      const [addName, setAddName] = useState('');
      const [addDesc, setAddDesc] = useState('');
      const [addBody, setAddBody] = useState('');

      const refresh = useCallback(async () => {
        setLoading(true);
        try {
          const list = await API.list();
          setSkills(list);
        } catch (e) {
          setToast('Failed to load skills: ' + e.message);
        }
        setLoading(false);
      }, []);

      useEffect(() => { refresh(); }, [refresh]);

      const showToast = (msg) => {
        setToast(msg);
        setTimeout(() => setToast(null), 3000);
      };

      const handleDelete = async (dir, name) => {
        try {
          const result = await API.delete(dir, name);
          if (result.ok) {
            showToast(`Deleted skill "${name}"`);
            refresh();
          } else {
            showToast('Delete failed: ' + result.error);
          }
        } catch (e) {
          showToast('Delete failed: ' + e.message);
        }
      };

      const handleAdd = async (e) => {
        e.preventDefault();
        if (!addName.trim()) { showToast('Skill name is required'); return; }
        try {
          const result = await API.add(addDir, addName.trim(), addDesc.trim(), addBody.trim());
          if (result.ok) {
            showToast(`Added skill "${result.name}"`);
            setAddName(''); setAddDesc(''); setAddBody('');
            refresh();
          } else {
            showToast('Add failed: ' + result.error);
          }
        } catch (e) {
          showToast('Add failed: ' + e.message);
        }
      };

      const dshSkills = skills.filter(s => s.directory === 'dsh');
      const agentSkills = skills.filter(s => s.directory === 'agent');

      const renderSkillList = (list, dir) => {
        if (list.length === 0) {
          return h('div', { style: styles.empty }, 'No skills found');
        }
        return list.map((s, i) =>
          h('div', { key: `${dir}-${s.name}-${i}`, style: styles.skillItem },
            h('div', { style: styles.skillInfo },
              h('div', { style: styles.skillName }, s.name),
              h('div', { style: styles.skillDesc }, s.description || '(no description)')
            ),
            h('button', {
              style: styles.deleteBtn,
              onClick: () => handleDelete(dir, s.name),
            }, 'Delete')
          )
        );
      };

      return [
        // Overlay backdrop
        h('div', {
          style: styles.overlay,
          onClick: onClose,
        }),
        // Panel
        h('div', {
          style: styles.panel,
          onClick: (e) => e.stopPropagation(),
        },
          // Header
          h('div', { style: styles.header },
            h('h2', { style: styles.title }, 'Skills Manager'),
            h('button', { style: styles.closeBtn, onClick: onClose }, '✕')
          ),
          // Body
          h('div', { style: styles.body },
            loading
              ? h('div', { style: styles.empty }, 'Loading...')
              : [
                  // DSH skills section
                  h('div', { style: styles.section, key: 'dsh-section' },
                    h('div', { style: styles.sectionTitle }, `DSH Skills (${dshSkills.length})`),
                    renderSkillList(dshSkills, 'dsh')
                  ),
                  // Agent skills section
                  h('div', { style: styles.section, key: 'agent-section' },
                    h('div', { style: styles.sectionTitle }, `Agent Skills (${agentSkills.length})`),
                    renderSkillList(agentSkills, 'agent')
                  ),
                ]
          ),
          // Add form
          h('form', { style: styles.addForm, onSubmit: handleAdd },
            h('div', { style: styles.formTitle }, 'Add Skill'),
            h('div', { style: styles.formRow },
              h('select', {
                style: { ...styles.input, width: '120px', flex: 'none' },
                value: addDir,
                onChange: (e) => setAddDir(e.target.value),
              },
                h('option', { value: 'dsh' }, 'DSH'),
                h('option', { value: 'agent' }, 'Agent')
              ),
              h('input', {
                style: styles.input,
                type: 'text',
                placeholder: 'Skill name (kebab-case)',
                value: addName,
                onChange: (e) => setAddName(e.target.value),
              })
            ),
            h('input', {
              style: { ...styles.input, marginBottom: '8px' },
              type: 'text',
              placeholder: 'Short description',
              value: addDesc,
              onChange: (e) => setAddDesc(e.target.value),
            }),
            h('textarea', {
              style: { ...styles.textarea, marginBottom: '8px' },
              placeholder: 'Skill body (Markdown)',
              value: addBody,
              onChange: (e) => setAddBody(e.target.value),
            }),
            h('button', { style: styles.addBtn, type: 'submit' }, 'Add Skill')
          )
        ),
        // Toast
        toast ? h('div', { style: styles.toast, key: 'toast' }, toast) : null,
      ];
    }

    // ── Plugin registration ───────────────────────────────────────

    let panelOpen = false;

    return {
      inject: ['slots'],
      apply(ctx) {
        // Register sidebar footer action button
        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register({
            name: 'sidebar.footer.action',
            id: 'skill-manager-entry',
            order: 10,
            label: 'Skills',
          }, function SidebarEntry() {
            return h(SidebarButton, {
              onClick: () => { panelOpen = true; },
            });
          })
        );

        // Register overlay panel
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({
            name: 'shell.overlay',
            id: 'skill-manager-panel',
            order: 10,
          }, function OverlayEntry() {
            if (!panelOpen) return null;
            return h(SkillPanel, {
              onClose: () => { panelOpen = false; },
            });
          })
        );
      },
    };
  },
});
