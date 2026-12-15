---
name: Abner’s CyberHome
description: A quiet, human-written digital study for essays, reading notes, and photographs — with zero generative AI intervention.
colors:
  paper: "oklch(98.2% 0.006 82)"
  surface: "oklch(95.8% 0.007 80)"
  surface-secondary: "oklch(93.4% 0.008 78)"
  rule: "oklch(88% 0.008 78)"
  rule-strong: "oklch(74% 0.011 75)"
  ink: "oklch(22% 0.011 65)"
  ink-soft: "oklch(37% 0.01 68)"
  ink-muted: "oklch(50% 0.008 70)"
  ink-faint: "oklch(59% 0.007 72)"
  accent: "oklch(46% 0.065 248)"
  accent-strong: "oklch(39% 0.072 248)"
  hover-wash: "oklch(95.2% 0.007 78)"
  focus-ring: "oklch(56% 0.1 248)"
  code-canvas: "oklch(22% 0.009 68)"
  code-rule: "oklch(33% 0.01 68)"
  code-ink: "oklch(93% 0.006 78)"
  code-ink-muted: "oklch(71% 0.007 74)"
typography:
  serif:
    fontFamily: "Source Serif 4 Variable, Noto Serif SC Variable, Songti SC, STSong, Georgia, serif"
  sans:
    fontFamily: "Inter Variable, PingFang SC, Hiragino Sans GB, system-ui, sans-serif"
  mono:
    fontFamily: "Maple Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
---

# Design System: Abner’s CyberHome

## Overview

**North Star: "The Quiet Personal Book & Colophon"**

The site is a calm, timeless personal sanctuary in the AI era — dedicated solely to independent thought, essays, reading notes, and photographs, with zero biographical clutter and zero generative AI content.

## Typography

- **Editorial Serif (`Source Serif 4 Variable` + `Noto Serif SC Variable`)**: Headings, post titles, and long-form prose. Designed by Adobe as optical siblings, Source Serif 4 and Noto Serif SC share stroke modulation, proportions, and calm literary rhythm across bilingual English and Chinese text. Self-hosted via Fontsource with pre-split unicode-range `.woff2` subsets.
- **Quiet Sans (`Inter Variable` + system CJK sans)**: Navigation, section labels, dates (tabular numerals), reading times, photo controls, and footer links.
- **Monospace (`Maple Mono`)**: Strictly reserved for inline code and fenced code blocks.

## Colors

- **Warm Archival Paper & Sumi Ink (Light)**: Soft unbleached cotton paper (`oklch(98.2% 0.006 82)`) paired with deep warm sumi ink (`oklch(22% 0.011 65)`), comfortable reading body ink (`oklch(37% 0.01 68)`), and restrained ink-blue accents (`oklch(46% 0.065 248)`).
- **Quiet Night Study (Dark)**: Warm charcoal ebony (`oklch(16.5% 0.008 68)`) paired with cream-ivory ink (`oklch(91.5% 0.009 78)`).

## Structure & Colophon

- **Centered `44rem` reading column** (wide `90rem` for `/photos`).
- **No personal intro or portfolio hero**: The homepage opens directly into recent writing (table-of-contents layout) followed by a four-frame strip of recent photographs.
- **Year-grouped archive**: `/blog` and `/zh/blog` organize essays chronologically by year.
- **Footer Colophon**: Quiet links (`GitHub · RSS`) on the left, paired with the **Zero Generative AI Intervention** stamp (`/zero-generative-ai.png`) on the right across every page.
