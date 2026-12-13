# Skill Manager

A multi-function plugin for DeepSeek Harness. Currently includes:

## Skill Manager

Manage skills across the two directories DSH scans: `<DSH_HOME>/skills` and `~/.agents/skills`.

### Features

- **List** — view all skills from both directories, grouped by source
- **Detail** — click a skill to view its full SKILL.md content, install path, and metadata
- **Manual create** — full-page editor to write a new skill (always saves to DSH directory)
- **Import** — import skills from ZIP files or Git repositories (with scan → confirm two-step flow)
- **Delete** — delete skills with confirmation prompt

### UI

A "技能" panel icon in the sidebar panel list (same area as Plugins and Scheduled tasks). Clicking it opens the management panel in the main column.

### Tool

The model can also call `skill_manager` directly:

- `skill_manager({ action: 'list' })` — list all skills
- `skill_manager({ action: 'add', name: 'my-skill', description: '...', body: '...' })` — add a skill
- `skill_manager({ action: 'delete', directory: 'dsh', name: 'old-skill' })` — delete a skill
- `skill_manager({ action: 'scan-zip', zipBase64: '...', zipFilename: '...' })` — scan zip for skills
- `skill_manager({ action: 'confirm-zip', zipBase64: '...', zipFilename: '...' })` — import scanned zip
- `skill_manager({ action: 'scan-git', gitUrl: '...', gitSubdir: '...' })` — scan git repo for skills
- `skill_manager({ action: 'confirm-git', gitUrl: '...', gitSubdir: '...' })` — import scanned git repo

## Skill file format

Skills are stored as directory bundles (`<name>/SKILL.md`) or flat files (`<name>.md`) with YAML frontmatter:

```markdown
---
name: my-skill
description: A short description.
---

# My Skill

Body content in Markdown.
```
