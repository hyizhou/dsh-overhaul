/**
 * dsh_oh — Client half（合并自 @local/skill-manager 与 @local/dsh-float-monitor）。
 *
 * 每个功能点是独立的 Loader 行（可在插件详情页「包含的组件」里单独开关）。
 * Client 周期性探测各功能点的 Host 路由是否存活：
 *   - /skill-manager/list            存活 → 挂载侧栏“技能”面板图标 + 主栏管理面板
 *   - /api/float-monitor/snapshot    存活 → 挂载 shell.overlay 半透明资源胶囊浮窗
 * 组件开关翻转（路由出现/消失）后，页面会在数秒内自动挂载/卸载对应 UI。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-oh',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef, useMemo } = React;

    const FEATURES_POLL_MS = 5000;
    /** 功能点 → 探测路由：路由可访问即视为该组件已启用。 */
    const FEATURE_PROBES = [
      { name: 'skillManager', path: '/skill-manager/list' },
      { name: 'floatMonitor', path: '/api/float-monitor/snapshot' },
    ];

    // ══════════════════════════════════════════════════════════════
    // Section 1: Skill Manager UI（技能管理器面板）
    // ================================================================

    const SM_API = {
      async list() {
        const res = await fetch('/skill-manager/list');
        return res.json();
      },
      async add(name, description, body) {
        const res = await fetch('/skill-manager/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, description, body }),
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
      async importZip(base64Data, filename) {
        const res = await fetch('/skill-manager/scan-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: base64Data, filename }),
        });
        return res.json();
      },
      async confirmZip(base64Data, filename) {
        const res = await fetch('/skill-manager/confirm-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: base64Data, filename }),
        });
        return res.json();
      },
      async scanGit(url, subdir) {
        const res = await fetch('/skill-manager/scan-git', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, subdir }),
        });
        return res.json();
      },
      async confirmGit(url, subdir) {
        const res = await fetch('/skill-manager/confirm-git', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, subdir }),
        });
        return res.json();
      },
    };

    function useIsMobile() {
      const [mobile, setMobile] = useState(
        typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches
      );
      useEffect(function () {
        const mq = window.matchMedia('(max-width: 768px)');
        const handler = function (e) { setMobile(e.matches); };
        mq.addEventListener('change', handler);
        return function () { mq.removeEventListener('change', handler); };
      }, []);
      return mobile;
    }

    // ── Style tokens ────────────────────────────────────────────

    var T = {
      bg: 'var(--dsw-alias-bg-base)',
      bg1: 'var(--dsw-alias-bg-layer-1)',
      bg2: 'var(--dsw-alias-bg-layer-2)',
      brd1: 'var(--dsw-alias-border-l1)',
      brd2: 'var(--dsw-alias-border-l2)',
      brand: 'var(--dsw-alias-brand-primary)',
      lbl1: 'var(--dsw-alias-label-primary)',
      lbl2: 'var(--dsw-alias-label-secondary)',
      err: 'var(--dsw-alias-state-error-primary)',
      ok: 'var(--dsw-alias-state-success-primary, #52c41a)',
      idle: 'var(--dsw-alias-state-idle-primary)',
    };

    var toastStyle = {
      position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)',
      padding: '10px 18px', borderRadius: '10px',
      background: T.bg2, border: '1px solid ' + T.brd1,
      color: T.lbl1, fontSize: '13px', zIndex: '10000',
      boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
      maxWidth: '90vw', textAlign: 'center',
    };

    var inputStyle = {
      width: '100%', padding: '10px 14px', borderRadius: '8px',
      border: '1px solid ' + T.brd1, background: T.bg1,
      color: T.lbl1, fontSize: '14px',
      outline: 'none', boxSizing: 'border-box',
    };

    // ── MetaCard component ──────────────────────────────────────

    function MetaCard(props) {
      return h('div', {
        style: {
          padding: '12px 14px', borderRadius: '10px',
          background: T.bg1, border: '1px solid ' + T.brd1,
        },
      },
        h('div', {
          style: {
            fontSize: '10px', fontWeight: '700', color: T.lbl2,
            textTransform: 'uppercase', letterSpacing: '0.6px',
            marginBottom: '4px',
          },
        }, props.label),
        h('div', {
          style: {
            fontSize: '12px', color: T.lbl1,
            fontFamily: props.mono ? "'SF Mono', Consolas, monospace" : 'inherit',
            wordBreak: 'break-all', lineHeight: '1.4',
          },
        }, props.value)
      );
    }

    // ── Detail view ─────────────────────────────────────────────

    function SkillDetailView(props) {
      var skill = props.skill;
      var isMobile = props.isMobile;
      var dirLabel = skill.directory === 'dsh' ? 'DSH 技能目录' : 'Agent 技能目录';
      var fmtLabel = skill.format === 'bundle' ? '目录束 (<name>/SKILL.md)' : '扁平文件 (<name>.md)';

      return h('div', {
        style: {
          height: '100%', display: 'flex', flexDirection: 'column',
          background: T.bg,
        },
      },
        // Back button — full width, left-aligned
        h('div', {
          style: {
            padding: isMobile ? '12px 16px' : '16px 24px',
            flexShrink: 0,
          },
        },
          h('button', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '7px 14px', borderRadius: '8px',
              border: '1px solid ' + T.brd1, background: T.bg1,
              color: T.lbl1, fontSize: '13px', cursor: 'pointer',
            },
            onClick: props.onBack,
          },
            h('svg', { width: '15', height: '15', viewBox: '0 0 16 16', fill: 'none' },
              h('path', { d: 'M10 3L5 8l5 5', stroke: 'currentColor', 'stroke-width': '2', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
            ),
            '返回列表'
          )
        ),
        // Content — constrained width, centered, scrollable
        h('div', {
          style: {
            maxWidth: isMobile ? '100%' : '760px',
            margin: '0 auto',
            width: '100%',
            flex: '1',
            overflowY: 'auto',
            padding: isMobile ? '0 16px 16px' : '0 24px 24px',
          },
        },
          // Hero card
          h('div', {
            style: {
              padding: isMobile ? '18px' : '24px',
              borderRadius: '14px',
              background: T.bg1, border: '1px solid ' + T.brd1,
              marginBottom: '20px',
            },
          },
            h('h1', {
              style: {
                fontSize: isMobile ? '18px' : '22px', fontWeight: '700',
                color: T.lbl1, margin: '0 0 8px 0', lineHeight: '1.3',
              },
            }, skill.name),
            h('p', {
              style: {
                fontSize: '13px', color: T.lbl2, lineHeight: '1.6',
                margin: '0',
              },
            }, skill.description || '(无描述)')
          ),
          // Metadata grid
          h('div', {
            style: {
              display: 'grid',
              gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 1fr',
              gap: '12px', marginBottom: '20px',
            },
          },
            h(MetaCard, { label: '安装目录', value: dirLabel }),
            h(MetaCard, { label: '文件格式', value: fmtLabel }),
            h(MetaCard, { label: '文件路径', value: skill.source, mono: true })
          ),
          // Content section
          h('div', { style: { marginBottom: '24px' } },
            h('div', {
              style: {
                display: 'flex', alignItems: 'center', gap: '8px',
                fontSize: '12px', fontWeight: '600', color: T.lbl2,
                textTransform: 'uppercase', letterSpacing: '0.6px',
                marginBottom: '10px',
              },
            },
              h('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'M5 4l-3 4 3 4M11 4l3 4-3 4', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
              ),
              'SKILL.md 完整内容'
            ),
            h('pre', {
              style: {
                background: T.bg1, border: '1px solid ' + T.brd1,
                borderRadius: '10px', padding: isMobile ? '14px' : '18px',
                fontSize: isMobile ? '12px' : '13px', lineHeight: '1.7',
                color: T.lbl1, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                fontFamily: "'SF Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace",
                maxHeight: isMobile ? '50vh' : '60vh',
                overflowY: 'auto', margin: '0',
              },
            }, skill.body || '(空)')
          ),
          // Delete button or confirmation bar
          props.pendingDelete
            ? h('div', {
                style: {
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
                  padding: '12px 16px', borderRadius: '10px',
                  background: T.bg1, border: '1px solid ' + T.brd2,
                },
              },
                h('div', { style: { flex: '1' } },
                  h('div', {
                    style: { fontSize: '13px', fontWeight: '500', color: T.lbl1, marginBottom: '2px' },
                  }, '确认删除技能 "' + skill.name + '"?'),
                  h('div', {
                    style: { fontSize: '11px', color: T.lbl2 },
                  }, '此操作不可撤销')
                ),
                h('div', { style: { display: 'flex', gap: '8px', flexShrink: '0' } },
                  h('button', {
                    style: {
                      padding: '7px 16px', borderRadius: '7px',
                      border: '1px solid ' + T.brd1, background: T.bg2,
                      color: T.lbl1, fontSize: '13px', cursor: 'pointer',
                    },
                    onClick: props.onCancelDelete,
                  }, '取消'),
                  h('button', {
                    style: {
                      padding: '7px 16px', borderRadius: '7px',
                      border: 'none', background: T.err, color: '#fff',
                      fontSize: '13px', fontWeight: '500', cursor: 'pointer',
                    },
                    onClick: props.onConfirmDelete,
                  }, '确认删除')
                )
              )
            : h('button', {
                style: {
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '9px 20px', borderRadius: '8px',
                  border: '1px solid ' + T.brd2, background: 'transparent',
                  color: T.err, fontSize: '13px', fontWeight: '500', cursor: 'pointer',
                },
                onClick: function () { props.onDelete(skill); },
              },
                h('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none' },
                  h('path', { d: 'M3 4h10M6 4V2h4v2M5 4l1 9h4l1-9', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
                ),
                '删除此技能'
              )
        )
      );
    }

    // ── Manual create view (full page) ──────────────────────────

    function ManualCreateView(props) {
      var isMobile = props.isMobile;
      var nameRef = useRef(null);
      var [name, setName] = useState('');
      var [description, setDescription] = useState('');
      var [body, setBody] = useState('---\nname: \ndescription: \n---\n\n');
      var [creating, setCreating] = useState(false);

      var handleSubmit = async function (e) {
        e.preventDefault();
        if (!name.trim()) { props.onToast('技能名称不能为空'); return; }
        setCreating(true);
        try {
          var result = await SM_API.add(name.trim(), description.trim(), body.trim());
          if (result.ok) {
            props.onToast('已添加技能 "' + result.name + '"');
            props.onDone();
          } else {
            props.onToast('添加失败: ' + result.error);
          }
        } catch (err) {
          props.onToast('添加失败: ' + err.message);
        }
        setCreating(false);
      };

      return h('div', {
        style: {
          height: '100%', display: 'flex', flexDirection: 'column',
          background: T.bg,
        },
      },
        // Header with back button
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: '12px',
            padding: isMobile ? '12px 16px' : '16px 24px',
            borderBottom: '1px solid ' + T.brd1,
            flexShrink: 0,
          },
        },
          h('button', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '7px 14px', borderRadius: '8px',
              border: '1px solid ' + T.brd1, background: T.bg1,
              color: T.lbl1, fontSize: '13px', cursor: 'pointer',
            },
            onClick: props.onBack,
          },
            h('svg', { width: '15', height: '15', viewBox: '0 0 16 16', fill: 'none' },
              h('path', { d: 'M10 3L5 8l5 5', stroke: 'currentColor', 'stroke-width': '2', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
            ),
            '返回'
          ),
          h('h2', {
            style: { fontSize: isMobile ? '16px' : '18px', fontWeight: '600', color: T.lbl1, margin: '0' },
          }, '手写技能')
        ),
        // Form — takes full remaining space
        h('form', {
          style: {
            flex: '1', overflowY: 'auto',
            padding: isMobile ? '16px' : '24px',
            maxWidth: isMobile ? '100%' : '760px',
            margin: '0 auto',
            width: '100%',
          },
          onSubmit: handleSubmit,
        },
          h('div', { style: { marginBottom: '16px' } },
            h('label', {
              style: {
                display: 'block', fontSize: '12px', fontWeight: '600',
                color: T.lbl2, marginBottom: '6px',
                textTransform: 'uppercase', letterSpacing: '0.5px',
              },
            }, '技能名称 (kebab-case)'),
            h('input', {
              style: inputStyle,
              type: 'text', placeholder: 'my-skill',
              value: name,
              onChange: function (e) { setName(e.target.value); },
              autoFocus: true,
            })
          ),
          h('div', { style: { marginBottom: '16px' } },
            h('label', {
              style: {
                display: 'block', fontSize: '12px', fontWeight: '600',
                color: T.lbl2, marginBottom: '6px',
                textTransform: 'uppercase', letterSpacing: '0.5px',
              },
            }, '简短描述'),
            h('input', {
              style: inputStyle,
              type: 'text', placeholder: '这个技能做什么用...',
              value: description,
              onChange: function (e) { setDescription(e.target.value); },
            })
          ),
          h('div', { style: { marginBottom: '16px' } },
            h('label', {
              style: {
                display: 'flex', alignItems: 'center', gap: '6px',
                fontSize: '12px', fontWeight: '600',
                color: T.lbl2, marginBottom: '6px',
                textTransform: 'uppercase', letterSpacing: '0.5px',
              },
            },
              h('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'M4 2h8v12H4zM6 5h4M6 7h4M6 9h4', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none', 'stroke-linecap': 'round' })
              ),
              'SKILL.md 内容'
            ),
            h('textarea', {
              style: {
                width: '100%', padding: '12px 14px', borderRadius: '8px',
                border: '1px solid ' + T.brd1, background: T.bg1,
                color: T.lbl1, fontSize: isMobile ? '13px' : '14px',
                lineHeight: '1.7', minHeight: isMobile ? '200px' : '300px',
                resize: 'vertical', fontFamily: "'SF Mono', 'Fira Code', Consolas, monospace",
                outline: 'none', boxSizing: 'border-box',
              },
              placeholder: '---\nname: my-skill\ndescription: ...\n---\n\n# My Skill\n\n...',
              value: body,
              onChange: function (e) { setBody(e.target.value); },
            })
          ),
          h('div', { style: { marginBottom: '20px' } },
            h('div', {
              style: {
                padding: '10px 14px', borderRadius: '8px',
                background: T.bg1, border: '1px solid ' + T.brd1,
                fontSize: '12px', color: T.lbl2, lineHeight: '1.5',
              },
            },
              '技能将保存到 DSH 技能目录。名称必须是 kebab-case（小写字母、数字、连字符）。'
            )
          ),
          h('button', {
            style: {
              padding: '10px 28px', borderRadius: '8px',
              border: 'none', background: T.brand, color: '#fff',
              fontSize: '14px', fontWeight: '500', cursor: 'pointer',
              opacity: creating ? '0.6' : '1',
            },
            type: 'submit', disabled: creating,
          }, creating ? '创建中...' : '创建技能')
        )
      );
    }

    // ── Import view ─────────────────────────────────────────────

    function ImportView(props) {
      var isMobile = props.isMobile;
      var [mode, setMode] = useState('zip');
      var [gitUrl, setGitUrl] = useState('');
      var [gitSubdir, setGitSubdir] = useState('');
      var [scanning, setScanning] = useState(false);
      var [confirming, setConfirming] = useState(false);
      var [scannedSkills, setScannedSkills] = useState(null);
      var [fileData, setFileData] = useState(null); // { base64, filename }
      var fileInputRef = useRef(null);

      // ── ZIP: file select → scan ──
      var handleFileSelect = function (e) {
        var file = e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = async function () {
          var base64 = btoa(String.fromCharCode.apply(null, new Uint8Array(reader.result)));
          setFileData({ base64: base64, filename: file.name });
          setScannedSkills(null);
          setScanning(true);
          try {
            var result = await SM_API.importZip(base64, file.name);
            setScannedSkills(result.skills || []);
          } catch (err) {
            props.onToast('扫描失败: ' + err.message);
          }
          setScanning(false);
        };
        reader.readAsArrayBuffer(file);
      };

      // ── ZIP: confirm import ──
      var handleZipConfirm = async function () {
        if (!fileData) return;
        setConfirming(true);
        try {
          var result = await SM_API.confirmZip(fileData.base64, fileData.filename);
          if (result.ok) {
            props.onToast('导入成功: ' + result.imported + ' 个技能, 跳过 ' + result.skipped + ' 个');
            props.onDone();
          } else {
            props.onToast('导入失败: ' + result.error);
          }
        } catch (err) {
          props.onToast('导入失败: ' + err.message);
        }
        setConfirming(false);
      };

      // ── Git: scan ──
      var handleGitScan = async function (e) {
        e.preventDefault();
        if (!gitUrl.trim()) { props.onToast('请输入 Git 仓库地址'); return; }
        setScanning(true);
        setScannedSkills(null);
        try {
          var result = await SM_API.scanGit(gitUrl.trim(), gitSubdir.trim());
          setScannedSkills(result.skills || []);
        } catch (err) {
          props.onToast('扫描失败: ' + err.message);
        }
        setScanning(false);
      };

      // ── Git: confirm import ──
      var handleGitConfirm = async function () {
        setConfirming(true);
        try {
          var result = await SM_API.confirmGit(gitUrl.trim(), gitSubdir.trim());
          if (result.ok) {
            props.onToast('导入成功: ' + result.imported + ' 个技能, 跳过 ' + result.skipped + ' 个');
            props.onDone();
          } else {
            props.onToast('导入失败: ' + result.error);
          }
        } catch (err) {
          props.onToast('导入失败: ' + err.message);
        }
        setConfirming(false);
      };

      // ── Render scan results ──
      var renderScanResults = function () {
        if (!scannedSkills || scannedSkills.length === 0) {
          return h('div', {
            style: {
              padding: '16px', borderRadius: '8px',
              background: T.bg1, border: '1px solid ' + T.brd1,
              fontSize: '13px', color: T.lbl2, textAlign: 'center',
            },
          }, '未找到技能');
        }
        var importable = scannedSkills.filter(function (s) { return !s.willSkip; });
        var skipped = scannedSkills.filter(function (s) { return s.willSkip; });
        return h('div', null,
          h('div', {
            style: {
              display: 'flex', alignItems: 'center', gap: '8px',
              fontSize: '13px', fontWeight: '600', color: T.lbl1,
              marginBottom: '12px',
            },
          },
            h('svg', { width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none' },
              h('path', { d: 'M3 8l3 3 7-7', stroke: 'currentColor', 'stroke-width': '2', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
            ),
            '扫描到 ' + scannedSkills.length + ' 个技能 (' + importable.length + ' 可导入, ' + skipped.length + ' 跳过)'
          ),
          scannedSkills.map(function (s, i) {
            return h('div', {
              key: 'scan-' + i,
              style: {
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '10px 14px', borderRadius: '8px', marginBottom: '6px',
                background: s.willSkip ? T.bg1 : T.bg1,
                border: '1px solid ' + (s.willSkip ? T.brd1 : T.brd1),
                opacity: s.willSkip ? '0.6' : '1',
              },
            },
              h('div', { style: { flex: '1', minWidth: '0' } },
                h('div', {
                  style: {
                    fontSize: '14px', fontWeight: '500', color: T.lbl1, marginBottom: '2px',
                  },
                }, s.name),
                h('div', {
                  style: {
                    fontSize: '12px', color: T.lbl2,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  },
                }, s.description || '(无描述)')
              ),
              s.willSkip
                ? h('span', {
                    style: {
                      fontSize: '11px', color: T.err, fontWeight: '500',
                      padding: '3px 8px', borderRadius: '4px',
                      background: 'transparent', border: '1px solid ' + T.brd2,
                      whiteSpace: 'nowrap', flexShrink: '0',
                    },
                  }, '跳过: ' + s.reason)
                : h('span', {
                    style: {
                      fontSize: '11px', color: T.ok, fontWeight: '500',
                      padding: '3px 8px', borderRadius: '4px',
                      background: T.bg2, border: '1px solid ' + T.brd1,
                      whiteSpace: 'nowrap', flexShrink: '0',
                    },
                  }, '可导入')
            );
          }),
          // Confirm button
          importable.length > 0
            ? h('button', {
                style: {
                  width: '100%', padding: '12px', borderRadius: '8px',
                  border: 'none', background: T.brand, color: '#fff',
                  fontSize: '14px', fontWeight: '500', cursor: 'pointer',
                  marginTop: '16px',
                  opacity: confirming ? '0.6' : '1',
                },
                onClick: function () { mode === 'zip' ? handleZipConfirm() : handleGitConfirm(); },
                disabled: confirming,
              }, confirming ? '导入中...' : '确认导入 ' + importable.length + ' 个技能')
            : h('div', {
                style: {
                  padding: '12px', borderRadius: '8px',
                  background: T.bg1, border: '1px solid ' + T.brd1,
                  fontSize: '13px', color: T.err, textAlign: 'center',
                  marginTop: '16px',
                },
              }, '没有可导入的技能')
        );
      };

      return h('div', {
        style: {
          height: '100%', display: 'flex', flexDirection: 'column',
          background: T.bg,
        },
      },
        // Header
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: '12px',
            padding: isMobile ? '12px 16px' : '16px 24px',
            borderBottom: '1px solid ' + T.brd1,
            flexShrink: 0,
          },
        },
          h('button', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '7px 14px', borderRadius: '8px',
              border: '1px solid ' + T.brd1, background: T.bg1,
              color: T.lbl1, fontSize: '13px', cursor: 'pointer',
            },
            onClick: props.onBack,
          },
            h('svg', { width: '15', height: '15', viewBox: '0 0 16 16', fill: 'none' },
              h('path', { d: 'M10 3L5 8l5 5', stroke: 'currentColor', 'stroke-width': '2', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
            ),
            '返回'
          ),
          h('h2', {
            style: { fontSize: isMobile ? '16px' : '18px', fontWeight: '600', color: T.lbl1, margin: '0' },
          }, '导入技能')
        ),
        // Mode tabs
        h('div', {
          style: {
            display: 'flex', gap: '0', padding: isMobile ? '12px 16px' : '16px 24px',
            borderBottom: '1px solid ' + T.brd1, flexShrink: 0,
          },
        },
          h('button', {
            style: {
              flex: '1', padding: '10px', borderRadius: '8px',
              border: '1px solid ' + (mode === 'zip' ? T.brand : T.brd1),
              background: mode === 'zip' ? T.brand : T.bg1,
              color: mode === 'zip' ? '#fff' : T.lbl1,
              fontSize: '13px', fontWeight: '500', cursor: 'pointer',
            },
            onClick: function () { setMode('zip'); setScannedSkills(null); },
          }, 'ZIP 包'),
          h('button', {
            style: {
              flex: '1', padding: '10px', borderRadius: '8px',
              border: '1px solid ' + (mode === 'git' ? T.brand : T.brd1),
              background: mode === 'git' ? T.brand : T.bg1,
              color: mode === 'git' ? '#fff' : T.lbl1,
              fontSize: '13px', fontWeight: '500', cursor: 'pointer',
            },
            onClick: function () { setMode('git'); setScannedSkills(null); },
          }, 'Git 仓库')
        ),
        // Content
        h('div', {
          style: {
            flex: '1', overflowY: 'auto',
            padding: isMobile ? '16px' : '24px',
            maxWidth: isMobile ? '100%' : '600px',
            margin: '0 auto',
            width: '100%',
          },
        },
          // Scan results (shown after scanning)
          scannedSkills !== null
            ? renderScanResults()
            : mode === 'zip'
              ? h('div', null,
                  h('div', {
                    style: {
                      border: '2px dashed ' + T.brd2, borderRadius: '12px',
                      padding: isMobile ? '32px 16px' : '48px 24px',
                      textAlign: 'center', cursor: 'pointer',
                      transition: 'border-color 0.15s, background 0.15s',
                    },
                    onClick: function () { fileInputRef.current && fileInputRef.current.click(); },
                    onMouseEnter: function (e) { e.currentTarget.style.borderColor = T.brand; e.currentTarget.style.background = T.bg1; },
                    onMouseLeave: function (e) { e.currentTarget.style.borderColor = T.brd2; e.currentTarget.style.background = 'transparent'; },
                  },
                    h('svg', { width: '40', height: '40', viewBox: '0 0 24 24', fill: 'none', style: { marginBottom: '12px' } },
                      h('path', { d: 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
                    ),
                    h('div', { style: { fontSize: '15px', fontWeight: '500', color: T.lbl1, marginBottom: '4px' } }, '点击选择 ZIP 文件'),
                    h('div', { style: { fontSize: '12px', color: T.lbl2 } }, '支持包含 <name>/SKILL.md 或 <name>.md 的压缩包'),
                    scanning
                      ? h('div', { style: { fontSize: '12px', color: T.brand, marginTop: '8px' } }, '扫描中...')
                      : null,
                    h('input', {
                      ref: fileInputRef, type: 'file', accept: '.zip',
                      style: { display: 'none' },
                      onChange: handleFileSelect,
                    })
                  ),
                  h('div', {
                    style: {
                      padding: '12px 14px', borderRadius: '8px',
                      background: T.bg1, border: '1px solid ' + T.brd1,
                      fontSize: '12px', color: T.lbl2, lineHeight: '1.6',
                      marginTop: '16px',
                    },
                  },
                    'ZIP 包内可以包含多个技能。选择文件后先扫描，列出找到的技能，确认后再导入。已存在的技能会被跳过。'
                  )
                )
              : h('form', { onSubmit: handleGitScan },
                  h('div', { style: { marginBottom: '16px' } },
                    h('label', {
                      style: {
                        display: 'block', fontSize: '12px', fontWeight: '600',
                        color: T.lbl2, marginBottom: '6px',
                        textTransform: 'uppercase', letterSpacing: '0.5px',
                      },
                    }, 'Git 仓库地址'),
                    h('input', {
                      style: inputStyle,
                      type: 'text', placeholder: 'https://github.com/user/repo.git',
                      value: gitUrl,
                      onChange: function (e) { setGitUrl(e.target.value); },
                    })
                  ),
                  h('div', { style: { marginBottom: '16px' } },
                    h('label', {
                      style: {
                        display: 'block', fontSize: '12px', fontWeight: '600',
                        color: T.lbl2, marginBottom: '6px',
                        textTransform: 'uppercase', letterSpacing: '0.5px',
                      },
                    }, '子目录 (可选)'),
                    h('input', {
                      style: inputStyle,
                      type: 'text', placeholder: 'skills/my-skill  (留空则扫描仓库根目录)',
                      value: gitSubdir,
                      onChange: function (e) { setGitSubdir(e.target.value); },
                    })
                  ),
                  h('div', {
                    style: {
                      padding: '12px 14px', borderRadius: '8px',
                      background: T.bg1, border: '1px solid ' + T.brd1,
                      fontSize: '12px', color: T.lbl2, lineHeight: '1.6',
                      marginBottom: '20px',
                    },
                  },
                    '输入 Git 仓库地址，先扫描列出找到的技能，确认后再导入。可选填写子目录路径。'
                  ),
                  h('button', {
                    style: {
                      padding: '10px 28px', borderRadius: '8px',
                      border: 'none', background: T.brand, color: '#fff',
                      fontSize: '14px', fontWeight: '500', cursor: 'pointer',
                      opacity: scanning ? '0.6' : '1',
                    },
                    type: 'submit', disabled: scanning,
                  }, scanning ? '扫描中...' : '扫描技能')
                )
        )
      );
    }

    // ── Main panel ────────────────────────────────────────────────

    function SkillManagerPanel() {
      var [skills, setSkills] = useState([]);
      var [loading, setLoading] = useState(true);
      var [toast, setToast] = useState(null);
      var [view, setView] = useState('list'); // 'list', 'detail', 'create', 'import'
      var [selectedSkill, setSelectedSkill] = useState(null);
      var [pendingDelete, setPendingDelete] = useState(null); // { dir, name } or null
      var isMobile = useIsMobile();

      var refresh = useCallback(async function () {
        setLoading(true);
        try {
          var list = await SM_API.list();
          setSkills(list);
        } catch (e) {
          setToast('加载技能失败: ' + e.message);
        }
        setLoading(false);
      }, []);

      useEffect(function () { refresh(); }, [refresh]);

      var showToast = function (msg) {
        setToast(msg);
        setTimeout(function () { setToast(null); }, 3000);
      };

      var handleDelete = async function (dir, name) {
        try {
          var result = await SM_API.delete(dir, name);
          if (result.ok) {
            showToast('已删除技能 "' + name + '"');
            refresh();
          } else {
            showToast('删除失败: ' + result.error);
          }
        } catch (e) {
          showToast('删除失败: ' + e.message);
        }
      };

      var dshSkills = skills.filter(function (s) { return s.directory === 'dsh'; });
      var agentSkills = skills.filter(function (s) { return s.directory === 'agent'; });

      // ── renderSection helper ──
      function renderSection(title, list, dir) {
        var sectionTitle = h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: '8px',
            fontSize: '12px', fontWeight: '600', color: T.lbl2,
            textTransform: 'uppercase', letterSpacing: '0.6px',
            marginBottom: '10px',
          },
        },
          h('span', {
            style: {
              width: '8px', height: '8px', borderRadius: '50%',
              background: dir === 'dsh' ? T.brand : T.idle,
            },
          }),
          title + ' (' + list.length + ')'
        );

        if (list.length === 0) {
          return h('div', { style: { marginBottom: '20px' } },
            sectionTitle,
            h('div', {
              style: {
                fontSize: '13px', color: T.lbl2, padding: '12px 14px',
                fontStyle: 'italic', borderRadius: '8px',
                background: T.bg1, border: '1px dashed ' + T.brd1,
              },
            }, '暂无技能')
          );
        }

        var items = list.map(function (s, i) {
          return h('div', {
            key: dir + '-' + s.name + '-' + i,
            style: {
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: isMobile ? '12px 14px' : '14px 18px',
              borderRadius: '10px', marginBottom: '6px',
              background: T.bg1, border: '1px solid ' + T.brd1,
              cursor: 'pointer', transition: 'border-color 0.15s, background 0.15s',
            },
            onClick: function () { setSelectedSkill(s); setView('detail'); },
            onMouseEnter: function (e) { e.currentTarget.style.borderColor = T.brd2; e.currentTarget.style.background = T.bg2; },
            onMouseLeave: function (e) { e.currentTarget.style.borderColor = T.brd1; e.currentTarget.style.background = T.bg1; },
          },
            h('div', { style: { flex: '1', minWidth: '0' } },
              h('div', {
                style: {
                  fontSize: isMobile ? '13px' : '14px', fontWeight: '500',
                  color: T.lbl1, marginBottom: '3px',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                },
              }, s.name),
              h('div', {
                style: {
                  fontSize: '12px', color: T.lbl2,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                },
              }, s.description || '(无描述)')
            ),
            h('button', {
              style: {
                background: 'none', border: '1px solid ' + T.brd2,
                borderRadius: '7px', padding: '5px 10px', cursor: 'pointer',
                fontSize: '12px', color: T.err, whiteSpace: 'nowrap',
                flexShrink: 0, opacity: '0.6', transition: 'opacity 0.15s',
              },
              onClick: function (e) { e.stopPropagation(); setPendingDelete({ dir: dir, name: s.name }); },
            }, '删除')
          );
        });

        return h('div', { style: { marginBottom: '20px' } }, sectionTitle, items);
      }

      // ── Detail view ──
      if (view === 'detail' && selectedSkill) {
        var detailPending = pendingDelete && pendingDelete.name === selectedSkill.name
          ? pendingDelete
          : null;
        return h('div', null,
          h(SkillDetailView, {
            skill: selectedSkill, isMobile: isMobile,
            onBack: function () { setView('list'); setPendingDelete(null); },
            onDelete: function (s) { setPendingDelete({ dir: s.directory, name: s.name }); },
            pendingDelete: detailPending,
            onCancelDelete: function () { setPendingDelete(null); },
            onConfirmDelete: function () {
              var pd = pendingDelete;
              setPendingDelete(null);
              handleDelete(pd.dir, pd.name);
              setView('list');
            },
          }),
          toast ? h('div', { style: toastStyle, key: 'toast' }, toast) : null
        );
      }

      // ── Manual create view ──
      if (view === 'create') {
        return h('div', null,
          h(ManualCreateView, {
            isMobile: isMobile,
            onBack: function () { setView('list'); },
            onDone: function () { setView('list'); refresh(); },
            onToast: showToast,
          }),
          toast ? h('div', { style: toastStyle, key: 'toast' }, toast) : null
        );
      }

      // ── Import view ──
      if (view === 'import') {
        return h('div', null,
          h(ImportView, {
            isMobile: isMobile,
            onBack: function () { setView('list'); },
            onDone: function () { setView('list'); refresh(); },
            onToast: showToast,
          }),
          toast ? h('div', { style: toastStyle, key: 'toast' }, toast) : null
        );
      }

      // ── List view ──
      return h('div', {
        style: {
          height: '100%', display: 'flex', flexDirection: 'column',
          background: T.bg,
        },
      },
        // Header
        h('div', {
          style: {
            padding: isMobile ? '14px 16px' : '18px 24px',
            borderBottom: '1px solid ' + T.brd1, flexShrink: 0,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' } },
            h('div', {
              style: {
                width: '32px', height: '32px', borderRadius: '8px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: T.brand,
              },
            },
              h('svg', { width: '18', height: '18', viewBox: '0 0 24 24', fill: 'none' },
                h('path', {
                  d: 'M12 2L4 5v6c0 5 3.5 9.5 8 11 4.5-1.5 8-6 8-11V5l-8-3z',
                  stroke: '#fff', 'stroke-width': '1.5', fill: 'none',
                })
              )
            ),
            h('h2', {
              style: { fontSize: isMobile ? '16px' : '18px', fontWeight: '600', color: T.lbl1, margin: '0' },
            }, '技能管理器')
          ),
          // Two action buttons
          h('div', { style: { display: 'flex', gap: '8px' } },
            h('button', {
              style: {
                flex: '1', padding: '9px 12px', borderRadius: '8px',
                border: '1px solid ' + T.brd1, background: T.bg1,
                color: T.lbl1, fontSize: '13px', fontWeight: '500', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
              },
              onClick: function () { setView('create'); },
            },
              h('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'M8 3v10M3 8h10', stroke: 'currentColor', 'stroke-width': '2', fill: 'none', 'stroke-linecap': 'round' })
              ),
              '手写技能'
            ),
            h('button', {
              style: {
                flex: '1', padding: '9px 12px', borderRadius: '8px',
                border: '1px solid ' + T.brd1, background: T.bg1,
                color: T.lbl1, fontSize: '13px', fontWeight: '500', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
              },
              onClick: function () { setView('import'); },
            },
              h('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'M8 1v10m0 0L5 8m3 3l3-3M3 13v2h10v-2', stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
              ),
              '导入技能'
            )
          )
        ),
        // Body
        h('div', {
          style: {
            flex: '1', overflowY: 'auto',
            padding: isMobile ? '16px' : '20px 24px',
          },
        },
          loading
            ? h('div', { style: { fontSize: '13px', color: T.lbl2, textAlign: 'center', padding: '40px 0' } }, '加载中...')
            : [
                renderSection('DSH 技能', dshSkills, 'dsh'),
                renderSection('Agent 技能', agentSkills, 'agent'),
              ]
        ),
        // Delete confirmation bar
        pendingDelete
          ? h('div', {
              style: {
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
                padding: isMobile ? '12px 16px' : '14px 24px',
                borderTop: '1px solid ' + T.brd1, flexShrink: 0,
                background: T.bg2,
              },
            },
              h('div', { style: { flex: '1', minWidth: '0' } },
                h('div', {
                  style: { fontSize: '13px', fontWeight: '500', color: T.lbl1, marginBottom: '2px' },
                }, '确认删除技能 "' + pendingDelete.name + '"?'),
                h('div', {
                  style: { fontSize: '11px', color: T.lbl2 },
                }, '此操作不可撤销')
              ),
              h('div', { style: { display: 'flex', gap: '8px', flexShrink: '0' } },
                h('button', {
                  style: {
                    padding: '7px 16px', borderRadius: '7px',
                    border: '1px solid ' + T.brd1, background: T.bg1,
                    color: T.lbl1, fontSize: '13px', cursor: 'pointer',
                  },
                  onClick: function () { setPendingDelete(null); },
                }, '取消'),
                h('button', {
                  style: {
                    padding: '7px 16px', borderRadius: '7px',
                    border: 'none', background: T.err, color: '#fff',
                    fontSize: '13px', fontWeight: '500', cursor: 'pointer',
                  },
                  onClick: function () {
                    var pd = pendingDelete;
                    setPendingDelete(null);
                    handleDelete(pd.dir, pd.name);
                  },
                }, '确认删除')
              )
            )
          : null,
        // Toast
        toast ? h('div', { style: toastStyle, key: 'toast' }, toast) : null
      );
    }

    // ══════════════════════════════════════════════════════════════
    // Section 2: Float Monitor UI（浮窗资源监控）
    // ================================================================

    const FM_API = '/api/float-monitor/snapshot';
    const FM_POLL_MS = 2500;
    const FM_NARROW = '(max-width: 767px)';
    const FM_POS_KEY = 'dsh-float-monitor:pos';
    // The capsule and the expanded panel share one stored position but have
    // very different sizes: dragging clamps to the element being dragged
    // (so the capsule can reach the screen edges), while the expanded
    // panel renders at a display-clamped position that keeps it fully
    // on screen.
    const FM_PANEL_W = 300;
    const FM_PANEL_H = 460;
    const FM_CAPSULE_W = 200;
    const FM_CAPSULE_H = 48;

    const fmZh = {
      title: '资源监控',
      cpu: 'CPU',
      memory: '内存',
      disk: '磁盘',
      network: '网络',
      load: '负载',
      uptime: '开机时长',
      host: '主机',
      cores: '核',
      expand: '展开资源详情',
      collapse: '收起',
      netDown: '↓',
      netUp: '↑',
      stale: '数据暂不可用',
      noData: '等待数据…',
      loadAria: '1/5/15 分钟负载',
    };
    const fmEn = {
      title: 'Resource Monitor',
      cpu: 'CPU',
      memory: 'Memory',
      disk: 'Disk',
      network: 'Network',
      load: 'Load',
      uptime: 'Uptime',
      host: 'Host',
      cores: 'cores',
      expand: 'Expand resource details',
      collapse: 'Collapse',
      netDown: '↓',
      netUp: '↑',
      stale: 'Data unavailable',
      noData: 'Waiting for data…',
      loadAria: '1/5/15-minute load average',
    };

    /** Format seconds as e.g. "3d 4h" / "2h 15m" / "45m". */
    function fmFmtUptime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return '—';
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600);
      const m = Math.floor((sec % 3600) / 60);
      if (d > 0) return `${d}d ${h}h`;
      if (h > 0) return `${h}h ${m}m`;
      return `${m}m`;
    }

    /** KB/s → KB/s or MB/s. */
    function fmFmtKbps(kbps) {
      if (kbps === null || kbps === undefined || !Number.isFinite(kbps)) return '—';
      if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
      return `${kbps.toFixed(0)} KB/s`;
    }

    function fmLoadPos() {
      try {
        const raw = JSON.parse(localStorage.getItem(FM_POS_KEY) ?? 'null');
        if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
          return { x: raw.x, y: raw.y };
        }
      } catch {}
      return null;
    }

    function fmSavePos(pos) {
      try {
        localStorage.setItem(FM_POS_KEY, JSON.stringify(pos));
      } catch {}
    }

    /** Clamp a (x, y) origin so a box of w×h stays fully on screen. */
    function fmClampBox(x, y, w, h) {
      const vw = document.documentElement.clientWidth ?? window.innerWidth;
      const vh = document.documentElement.clientHeight ?? window.innerHeight;
      return {
        x: Math.max(8, Math.min(x, Math.max(8, vw - w - 8))),
        y: Math.max(8, Math.min(y, Math.max(8, vh - h - 8))),
      };
    }

    /** Usage bar colour: calm accent, amber past 70%, error past 90%. */
    function fmBarColor(pct) {
      if (pct >= 90) return 'var(--dsw-alias-state-error-primary)';
      if (pct >= 70) return 'var(--dsw-alias-state-warning-primary, #e6a23c)';
      return 'var(--dsw-alias-state-business-primary)';
    }

    /** Live CPU history sparkline drawn from the host history ring. */
    function FmSparkline({ history }) {
      const pts = (history ?? []).filter((p) => p && Number.isFinite(p.cpu));
      if (pts.length < 2) return null;
      const w = 100;
      const hgt = 32;
      const step = w / (pts.length - 1);
      const d = pts
        .map((p, i) => `${(i * step).toFixed(3)},${(100 - (p.cpu / 100) * hgt).toFixed(3)}`)
        .join(' ');
      return h('svg', {
        viewBox: `0 0 ${w} ${hgt}`,
        preserveAspectRatio: 'none',
        width: '100%',
        height: hgt,
        'aria-hidden': true,
        style: { display: 'block' },
      }, h('polyline', {
        points: d,
        fill: 'none',
        stroke: 'var(--dsw-alias-state-business-primary)',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        vectorEffect: 'non-scaling-stroke',
      }));
    }

    /** Collapsed pill: CPU / memory mini stats, draggable, tap to expand. */
    function FmCapsule({ sample, t, aria, onActivate, drag }) {
      const cpu = sample?.cpu;
      const mem = sample?.mem?.percent;
      return h('div', {
        className: 'fm-capsule',
        role: 'button',
        tabIndex: 0,
        'aria-label': aria,
        ...drag,
        onKeyDown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onActivate();
          }
        },
      },
        h('div', { className: 'fm-capsule-stat' },
          h('span', { className: 'fm-capsule-label' }, t('cpu')),
          h('span', { className: 'fm-capsule-value' }, Number.isFinite(cpu) ? `${Math.round(cpu)}%` : '—'),
          h('span', { className: 'fm-capsule-bar' },
            h('span', {
              className: 'fm-capsule-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, cpu ?? 0))}%`, background: fmBarColor(cpu ?? 0) },
            })),
        ),
        h('span', { className: 'fm-capsule-sep' }),
        h('div', { className: 'fm-capsule-stat' },
          h('span', { className: 'fm-capsule-label' }, t('memory')),
          h('span', { className: 'fm-capsule-value' }, Number.isFinite(mem) ? `${Math.round(mem)}%` : '—'),
          h('span', { className: 'fm-capsule-bar' },
            h('span', {
              className: 'fm-capsule-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, mem ?? 0))}%`, background: fmBarColor(mem ?? 0) },
            })),
        ),
      );
    }

    /** Expanded detail panel (desktop floating card / mobile bottom sheet). */
    function FmPanel({ sample, history, t, mobile, stale, onCollapse, drag }) {
      const s = sample;
      const row = (label, value, pct) => h('div', { className: 'fm-row' },
        h('div', { className: 'fm-row-head' },
          h('span', { className: 'fm-row-label' }, label),
          h('span', { className: 'fm-row-value' }, value),
        ),
        pct === undefined || pct === null || !Number.isFinite(pct)
          ? null
          : h('span', { className: 'fm-row-bar' },
            h('span', {
              className: 'fm-row-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: fmBarColor(pct) },
            })),
      );
      return h('div', {
        className: mobile ? 'fm-panel fm-panel-sheet' : 'fm-panel',
      },
        h('div', { className: 'fm-grabber', 'aria-hidden': true }),
        h('div', { className: 'fm-panel-head', ...(mobile ? {} : drag) },
          h('span', { className: 'fm-panel-title' }, t('title')),
          stale ? h('span', { className: 'fm-stale' }, t('stale')) : null,
          h('button', {
            type: 'button',
            className: 'fm-collapse',
            'aria-label': t('collapse'),
            onClick: onCollapse,
          }, '×'),
        ),
        h('div', { className: 'fm-spark' }, h(FmSparkline, { history })),
        s
          ? h('div', { className: 'fm-rows' },
            row(t('cpu'), `${Math.round(s.cpu ?? 0)}% · ${s.cpuCores ?? '—'} ${t('cores')}`, s.cpu),
            row(t('memory'), `${s.mem?.fmtUsed} / ${s.mem?.fmtTotal}`, s.mem?.percent),
            s.disk ? row(t('disk'), `${s.disk.fmtUsed} / ${s.disk.fmtTotal}`, s.disk.percent) : null,
            s.net
              ? h('div', { className: 'fm-row fm-row-inline' },
                h('span', { className: 'fm-row-label' }, t('network')),
                h('span', { className: 'fm-row-value' },
                  `${t('netDown')} ${fmFmtKbps(s.net.rxKbps)} · ${t('netUp')} ${fmFmtKbps(s.net.txKbps)}`),
              )
              : null,
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('load')),
              h('span', { className: 'fm-row-value', title: t('loadAria') },
                (s.load ?? []).map((v) => (Number.isFinite(v) ? v.toFixed(2) : '—')).join(' / ') || '—'),
            ),
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('uptime')),
              h('span', { className: 'fm-row-value' }, fmFmtUptime(s.uptimeSec)),
            ),
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('host')),
              h('span', { className: 'fm-row-value fm-row-host' }, `${s.hostname} · ${s.platform}`),
            ),
          )
          : h('div', { className: 'fm-empty' }, t('noData')),
      );
    }

    function FloatMonitor(props) {
      const t = props.t;
      const [sample, setSample] = useState(null);
      const [history, setHistory] = useState([]);
      const [expanded, setExpanded] = useState(false);
      const [stale, setStale] = useState(false);
      const [pos, setPos] = useState(fmLoadPos);
      const [narrow, setNarrow] = useState(
        () => typeof window !== 'undefined' && window.matchMedia?.(FM_NARROW)?.matches,
      );
      const drag = useRef(null);

      // Narrow-viewport tracking + position clamping on resize.
      useEffect(() => {
        const mq = window.matchMedia?.(FM_NARROW);
        const onMq = () => setNarrow(mq?.matches ?? false);
        mq?.addEventListener?.('change', onMq);
        const onResize = () => {
          setPos((p) => {
            if (!p) return p;
            // Keep the capsule (which renders at the stored position when
            // collapsed) inside the viewport; the expanded panel clamps
            // its own display position separately.
            const next = fmClampBox(p.x, p.y, FM_CAPSULE_W, FM_CAPSULE_H);
            return next.x === p.x && next.y === p.y ? p : next;
          });
        };
        window.addEventListener('resize', onResize);
        return () => {
          mq?.removeEventListener?.('change', onMq);
          window.removeEventListener('resize', onResize);
        };
      }, []);

      // Polling: one in-flight request at a time, paused while hidden.
      useEffect(() => {
        let stopped = false;
        let timer = null;
        let controller = null;
        const tick = async () => {
          if (stopped || document.hidden || controller) return;
          controller = new AbortController();
          try {
            const res = await fetch(FM_API, { cache: 'no-store', signal: controller.signal });
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            if (stopped) return;
            if (data?.ok !== true || !data.sample) throw new Error('bad payload');
            setSample(data.sample);
            setHistory(Array.isArray(data.history) ? data.history : []);
            setStale(false);
          } catch {
            if (!stopped) setStale(true);
          } finally {
            controller = null;
          }
        };
        void tick();
        timer = setInterval(tick, FM_POLL_MS);
        const onVisible = () => {
          if (!document.hidden) void tick();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          stopped = true;
          if (timer) clearInterval(timer);
          controller?.abort();
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, []);

      // Clamp a position restored from localStorage once on mount: the
      // window may have been resized since the position was saved.
      useEffect(() => {
        setPos((p) => {
          if (!p) return p;
          const next = fmClampBox(p.x, p.y, FM_CAPSULE_W, FM_CAPSULE_H);
          return next.x === p.x && next.y === p.y ? p : next;
        });
      }, []);

      // Escape collapses an expanded panel.
      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') setExpanded(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, []);

      // Pointer-drag: capture, move the fixed box under the pointer,
      // clamp to the viewport using the DRAGGED element's own size, so the
      // capsule can reach the screen edges. A still pointer is a tap.
      const beginDrag = useCallback((e) => {
        if (e.button !== undefined && e.button !== 0) return;
        // Never start a drag on a control: keep its click intact.
        if (e.target?.closest?.('button, a, input, textarea, select')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        // Dragging the expanded panel's head must clamp to the whole PANEL
        // box, not the head bar's own size, or the panel would slide off.
        const isPanelHead = e.currentTarget.classList?.contains('fm-panel-head');
        drag.current = {
          id: e.pointerId,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          offX: e.clientX - rect.left,
          offY: e.clientY - rect.top,
          w: isPanelHead ? FM_PANEL_W : rect.width,
          h: isPanelHead ? FM_PANEL_H : rect.height,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
      }, []);

      const moveDrag = useCallback((e) => {
        const node = drag.current;
        if (!node || node.id !== e.pointerId) return;
        if (!node.moved) {
          // Ignore jitter inside the tap slop: a still pointer is a tap.
          if (Math.hypot(e.clientX - node.startX, e.clientY - node.startY) < 4) return;
          node.moved = true;
        }
        const next = fmClampBox(e.clientX - node.offX, e.clientY - node.offY, node.w, node.h);
        setPos(next);
      }, []);

      const endDrag = useCallback((e) => {
        const node = drag.current;
        drag.current = null;
        if (!node || node.id !== e.pointerId) return;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        if (node.moved) {
          setPos((p) => {
            if (p) fmSavePos(p);
            return p;
          });
        } else {
          // A still pointer is a tap: expand (no-op when already expanded,
          // e.g. a tap on the expanded panel's drag header).
          setExpanded(true);
        }
      }, []);

      const toggle = useCallback(() => setExpanded((v) => !v), []);

      // Pointer handlers shared by the capsule and the expanded panel's head.
      const handlers = useMemo(
        () => ({
          onPointerDown: beginDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
        }),
        [beginDrag, moveDrag, endDrag],
      );

      // Display position: the capsule renders at its stored position (so it
      // can sit at the screen edges); the expanded panel renders at a
      // position clamped to the PANEL box, so the whole panel stays on
      // screen even when the capsule's stored position is near an edge.
      const vw = document.documentElement.clientWidth ?? window.innerWidth;
      const vh = document.documentElement.clientHeight ?? window.innerHeight;
      let style;
      if (narrow && expanded) {
        style = undefined; // CSS-anchored bottom sheet
      } else if (!pos) {
        if (expanded) {
          // Default anchor for the panel: bottom-right when it fits,
          // top-left on a short viewport so the panel's top is never cut.
          style = vw - 32 >= FM_PANEL_W && vh - 32 >= FM_PANEL_H
            ? { right: '16px', bottom: '16px' }
            : { left: '16px', top: '16px' };
        } else {
          style = { right: '16px', bottom: '16px' };
        }
      } else if (!expanded) {
        style = { left: `${pos.x}px`, top: `${pos.y}px` };
      } else {
        const d = fmClampBox(pos.x, pos.y, FM_PANEL_W, FM_PANEL_H);
        style = { left: `${d.x}px`, top: `${d.y}px` };
      }

      const rootClass = ['fm-root', expanded ? 'fm-root-expanded' : '', narrow ? 'fm-root-narrow' : '']
        .filter(Boolean)
        .join(' ');

      return h('div', {
        className: rootClass,
        style: narrow && expanded ? undefined : style,
      },
        h('style', { dangerouslySetInnerHTML: { __html: FM_CSS } }),
        expanded
          ? h(FmPanel, {
            sample,
            history,
            t,
            mobile: narrow,
            stale,
            onCollapse: () => setExpanded(false),
            drag: handlers,
          })
          : h(FmCapsule, {
            sample,
            t,
            aria: t('expand'),
            onActivate: toggle,
            drag: handlers,
          }),
      );
    }

    const FM_CSS = `
.fm-root{position:fixed;z-index:30;pointer-events:auto;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary)}
.fm-capsule{display:flex;align-items:center;gap:10px;box-sizing:border-box;width:max-content;min-height:44px;padding:7px 14px;border-radius:999px;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;background:color-mix(in srgb, var(--dsw-alias-bg-base) 66%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-panel);backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(14px));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(14px));transition:box-shadow .15s}
.fm-capsule:hover{box-shadow:var(--dsw-elevation-prominent)}
.fm-root-narrow .fm-capsule{min-height:40px;padding:6px 12px}
.fm-capsule-stat{display:flex;flex-direction:column;gap:2px;min-width:52px}
.fm-capsule-label{font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}
.fm-capsule-value{font-size:13px;font-weight:600;line-height:18px;font-variant-numeric:tabular-nums}
.fm-capsule-bar{height:3px;border-radius:2px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent);overflow:hidden}
.fm-capsule-bar-fill{display:block;height:100%;border-radius:2px;transition:width .5s ease}
.fm-capsule-sep{width:1px;align-self:stretch;background:var(--dsw-alias-border-l2)}
.fm-panel{box-sizing:border-box;width:300px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 16px);overflow-y:auto;padding:10px 12px 12px;border-radius:var(--dsw-radius-xl,16px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent);backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(18px));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(18px))}
.fm-panel *{user-select:text;-webkit-user-select:text}
.fm-grabber{display:none}
.fm-panel-head{display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.fm-panel-title{font-size:13px;font-weight:600;flex:1;min-width:0;overflow-wrap:anywhere}
.fm-stale{font-size:10px;color:var(--dsw-alias-state-error-primary);flex:none}
.fm-collapse{width:24px;height:24px;border:none;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;cursor:pointer;flex:none}
.fm-collapse:hover{background:var(--dsw-alias-interactive-bg-hover)}
.fm-spark{margin:2px 0 8px}
.fm-rows{display:flex;flex-direction:column;gap:7px}
.fm-row{display:flex;flex-direction:column;gap:4px;min-width:0}
.fm-row-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0}
.fm-row-label{font-size:11px;color:var(--dsw-alias-label-tertiary);flex:none;line-height:16px}
.fm-row-value{font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;text-align:right;min-width:0;overflow-wrap:anywhere;line-height:17px}
.fm-row-bar{height:4px;border-radius:2px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent);overflow:hidden}
.fm-row-bar-fill{display:block;height:100%;border-radius:2px;transition:width .5s ease}
.fm-row-inline{flex-direction:row;align-items:baseline;justify-content:space-between}
.fm-row-host{white-space:normal;word-break:break-word;text-align:right}
.fm-empty{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:12px 0;text-align:center}
.fm-panel-sheet{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));top:auto;width:auto;max-height:min(70dvh,560px);overflow-y:auto;border-radius:var(--dsw-radius-xl,16px)}
.fm-panel-sheet .fm-grabber{display:block;width:36px;height:4px;border-radius:2px;background:var(--dsw-alias-border-l3);margin:2px auto 8px}
.fm-panel-sheet .fm-panel-head{cursor:default}
@media (prefers-reduced-transparency:reduce){.fm-capsule,.fm-panel{background:var(--dsw-alias-bg-base);backdrop-filter:none;-webkit-backdrop-filter:none}}
@media (pointer:coarse){.fm-capsule{min-height:44px}}
`;

    // ══════════════════════════════════════════════════════════════
    // Section 3: Feature registration + 组件开关对账
    // ================================================================

    /** 注册技能管理器 UI：侧栏图标 + 主栏面板。返回卸载函数。 */
    function registerSkillManagerUI(ctx) {
      try {
        const offIcon = ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'skills',
            order: 20,
            label: '技能',
          }, function SidebarIcon() {
            return h('svg', {
              viewBox: '0 0 24 24', width: '20', height: '20',
              fill: 'none', style: { display: 'block' },
            },
              h('path', {
                d: 'M12 2L4 5v6c0 5 3.5 9.5 8 11 4.5-1.5 8-6 8-11V5l-8-3z',
                stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none',
              })
            );
          });
        });
        const offMain = ctx.slots.inject('main', function () {
          return ctx.slots.register({
            name: 'main',
            key: 'skills',
          }, function MainPanel() {
            return h(SkillManagerPanel);
          });
        });
        return function () { offMain(); offIcon(); };
      } catch (error) {
        // 重复注册等竞态只降级为告警，不拖垮本模块的其余功能。
        console.warn('[dsh-oh] skill-manager UI 注册失败:', error);
        return function () {};
      }
    }

    /** 注册浮窗资源监控 UI：词典 + shell.overlay 胶囊浮窗。返回卸载函数。 */
    function registerFloatMonitorUI(ctx) {
      try {
        const NS = 'float-monitor';
        const offLocale = ctx.effect(
          () => ctx.locale.register(NS, { zh: fmZh, en: fmEn }),
          'dsh-oh: float-monitor dictionaries',
        );
        const t = ctx.locale.bind(NS);
        const offSlot = ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-oh-float-monitor',
            order: 100,
            locale: NS,
            inject: () => ({ t }),
          }, FloatMonitor),
        );
        return function () { offSlot(); offLocale(); };
      } catch (error) {
        console.warn('[dsh-oh] float-monitor UI 注册失败:', error);
        return function () {};
      }
    }

    // ── Plugin registration ───────────────────────────────────────

    return {
      inject: ['slots', 'locale'],
      apply: function (ctx) {
        const active = { skillManager: null, floatMonitor: null };

        const setFeature = function (name, enabled) {
          const current = active[name];
          if (enabled && !current) {
            active[name] = name === 'skillManager'
              ? registerSkillManagerUI(ctx)
              : registerFloatMonitorUI(ctx);
          } else if (!enabled && current) {
            active[name] = null;
            current();
          }
        };

        const check = async function () {
          for (const { name, path } of FEATURE_PROBES) {
            try {
              const res = await fetch(path, { method: 'HEAD', cache: 'no-store' });
              // 路由存在且可访问 → 组件已启用；404（组件关闭）→ 卸载 UI。
              setFeature(name, res.ok);
            } catch {
              /* Host 重载间隙或网络抖动：保持现状 */
            }
          }
        };

        ctx.effect(() => {
          void check();
          const timer = setInterval(() => void check(), FEATURES_POLL_MS);
          const onVisible = function () { if (!document.hidden) void check(); };
          document.addEventListener('visibilitychange', onVisible);
          return function () {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            for (const name of Object.keys(active)) {
              active[name]?.();
              active[name] = null;
            }
          };
        }, 'dsh-oh: component reconciliation');
      },
    };
  },
});
