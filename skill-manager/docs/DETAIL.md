# Skill Manager

Manage skills across the two directories DSH scans: `<DSH_HOME>/skills` and `~/.agent/skills`.

## Features

- **List** — view all skills from both directories, grouped by source
- **Add** — create a new skill in either directory
- **Delete** — remove an existing skill from either directory

## UI

A "Skills" button appears in the sidebar footer. Clicking it opens an overlay panel with:

- A list of all skills, grouped by DSH and Agent directories
- A delete button on each skill row
- An add form at the bottom with directory selector, name, description, and body fields

## Tool

The model can also call `skill_manager` directly:

- `skill_manager({ action: 'list' })` — list all skills
- `skill_manager({ action: 'add', directory: 'dsh', name: 'my-skill', description: '...', body: '...' })` — add a skill
- `skill_manager({ action: 'delete', directory: 'agent', name: 'old-skill' })` — delete a skill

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
