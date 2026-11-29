import { useEffect, useRef } from 'react';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { indentWithTab } from '@codemirror/commands';
import { oneDark } from '@codemirror/theme-one-dark';
import { setDiagnostics, lintGutter, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import type { Diagnostic } from '../gpu/compile.js';
import { wgsl, frameJs } from './languages.js';

interface Props {
  /** Identity of the document. Each key keeps its own undo history. */
  docKey: string;
  value: string;
  language: 'js' | 'wgsl';
  diagnostics: Diagnostic[];
  libNames: () => string[];
  onChange: (text: string) => void;
  onSave: () => void;
}

export function CodeEditor({ docKey, value, language, diagnostics, libNames, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const current = useRef<string>('');
  const cb = useRef({ onChange, onSave, libNames });
  cb.current = { onChange, onSave, libNames };

  const extensions = (lang: 'js' | 'wgsl'): Extension[] => [
    basicSetup,
    keymap.of([indentWithTab, { key: 'Mod-s', preventDefault: true, run: () => { cb.current.onSave(); return true; } }]),
    oneDark,
    lintGutter(),
    lang === 'wgsl' ? wgsl(() => cb.current.libNames()) : frameJs(),
    EditorView.updateListener.of(u => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()); }),
    EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { fontFamily: 'var(--mono)' } }),
  ];

  useEffect(() => {
    view.current = new EditorView({ parent: host.current! });
    return () => view.current?.destroy();
  }, []);

  // switch documents, keeping per-document state (undo, selection, scroll)
  useEffect(() => {
    const v = view.current!;
    if (current.current) states.current.set(current.current, v.state);
    let s = states.current.get(docKey);
    if (!s || s.doc.toString() !== value) {
      s = EditorState.create({ doc: value, extensions: extensions(language) });
    }
    v.setState(s);
    current.current = docKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  // external value change for the same doc (revert, reload)
  useEffect(() => {
    const v = view.current!;
    if (v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    const v = view.current!;
    const doc = v.state.doc;
    const cm: CmDiagnostic[] = diagnostics.map(d => {
      const line = doc.line(Math.min(Math.max(1, d.line), doc.lines));
      const from = Math.min(line.to, line.from + Math.max(0, d.col - 1));
      return { from, to: Math.max(from, line.to), severity: d.severity, message: d.message };
    });
    v.dispatch(setDiagnostics(v.state, cm));
  }, [diagnostics, docKey]);

  return <div className="code-editor" ref={host} />;
}
