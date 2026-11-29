import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

// CodeMirror themed entirely from ygg-ui tokens, so the editor follows whatever theme the
// app sets. Syntax colours use the tint foregrounds, which ygg-ui keeps at readable contrast
// on every theme.

const chrome = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--ygg-body-color)',
    backgroundColor: 'var(--ygg-panel-background-color)',
    fontSize: 'var(--ygg-font-size-small)',
  },
  '.cm-scroller': { fontFamily: 'var(--ygg-font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--ygg-color-primary-400)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ygg-color-primary-400)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'color-mix(in srgb, var(--ygg-color-primary-500) 30%, transparent)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--ygg-surface-raised-color) 70%, transparent)' },
  '.cm-gutters': {
    backgroundColor: 'var(--ygg-panel-background-color)',
    color: 'var(--ygg-text-faint)',
    border: 'none',
    borderRight: '1px solid var(--ygg-surface-border-soft-color)',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ygg-text-muted)' },
  '.cm-matchingBracket, .cm-nonmatchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--ygg-color-primary-500) 22%, transparent)',
    outline: 'none',
  },
  '.cm-searchMatch': { backgroundColor: 'var(--ygg-tint-warning-background)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--ygg-surface-raised-color)', border: 'none', color: 'var(--ygg-text-muted)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--ygg-surface-overlay-color)',
    color: 'var(--ygg-body-color)',
    border: '1px solid var(--ygg-panel-border-color)',
    borderRadius: 'var(--ygg-border-radius-small)',
    boxShadow: 'var(--ygg-shadow-medium)',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--ygg-tint-primary-background)',
    color: 'var(--ygg-text-strong)',
  },
  '.cm-completionDetail': { color: 'var(--ygg-text-muted)', fontStyle: 'normal' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--ygg-tint-danger-foreground)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--ygg-tint-warning-foreground)' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy var(--ygg-tint-danger-foreground)' },
  '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy var(--ygg-tint-warning-foreground)' },
  '.cm-panels': { backgroundColor: 'var(--ygg-surface-raised-color)', color: 'var(--ygg-body-color)' },
}, { dark: true });

const syntax = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.modifier], color: 'var(--ygg-tint-primary-foreground)' },
  { tag: [t.typeName, t.className], color: 'var(--ygg-tint-info-foreground)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--ygg-tint-warning-foreground)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--ygg-tint-success-foreground)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--ygg-text-accent)' },
  { tag: [t.special(t.variableName), t.meta, t.annotation], color: 'var(--ygg-tint-danger-foreground)' },
  { tag: [t.propertyName], color: 'var(--ygg-text-strong)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--ygg-text-faint)', fontStyle: 'italic' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--ygg-text-muted)' },
]);

export const yggEditorTheme = [chrome, syntaxHighlighting(syntax)];
