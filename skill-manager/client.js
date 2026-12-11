/**
 * Skill Manager — Client side
 *
 * Registers a "Skills" panel icon in the sidebar panel list, and renders
 * the management panel in the main column. Supports:
 *   - List skills from DSH + Agent directories
 *   - Click a skill to view its full detail
 *   - Manual creation: full-page editor (name, description, body)
 *   - Import: from zip file or git repo/subdirectory
 *   - Delete skills
 * Mobile-responsive.
 */

window.__ModuleLoader__.load({
  id: '@local/skill-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    // ── API helpers ───────────────────────────────────────────────

    const API = {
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

    // ── Mobile detection ────────────────────────────────────────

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
      idle: 'var(--dsw-alias-state-idle-primary)',
    };

    // ── Shared styles ─────────────────────────────────────────────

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
          var result = await API.add(name.trim(), description.trim(), body.trim());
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
            var result = await API.importZip(base64, file.name);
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
          var result = await API.confirmZip(fileData.base64, fileData.filename);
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
          var result = await API.scanGit(gitUrl.trim(), gitSubdir.trim());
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
          var result = await API.confirmGit(gitUrl.trim(), gitSubdir.trim());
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
          var list = await API.list();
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
          var result = await API.delete(dir, name);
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

    // ── Plugin registration ───────────────────────────────────────

    return {
      inject: ['slots'],
      apply: function (ctx) {
        ctx.slots.inject('sidebar.panellist', function () {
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

        ctx.slots.inject('main', function () {
          return ctx.slots.register({
            name: 'main',
            key: 'skills',
          }, function MainPanel() {
            return h(SkillManagerPanel);
          });
        });
      },
    };
  },
});
