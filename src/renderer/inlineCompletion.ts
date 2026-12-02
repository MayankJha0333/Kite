// Inline completion for an address field (see shared/autocomplete.ts): the rest of the site
// follows what is typed, selected, and the field behaves like a browser's.
//   → or Tab accepts it. Backspace or Delete takes it away and nothing new is offered until
//   something is typed. Esc takes it away first. Clicking or moving the caret accepts it.
//   An input method that is still composing is never completed.
// Every field that takes an address uses this, so they all do the same.

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

export function useInlineCompletion(ref: RefObject<HTMLInputElement | null>, initial: string, complete: (typed: string) => string | null) {
  const [typed, setTypedState] = useState(initial);
  const [suffix, setSuffix] = useState('');
  const composing = useRef(false);
  const completeRef = useRef(complete);
  completeRef.current = complete;
  const suffixRef = useRef(suffix);
  suffixRef.current = suffix;
  const shown = typed + suffix;

  useLayoutEffect(() => {
    const el = ref.current;
    if (suffix && el && document.activeElement === el) el.setSelectionRange(typed.length, typed.length + suffix.length);
  }, [ref, typed, suffix]);

  /** Replace the text without offering a completion (Esc clearing the box, a row completed with Tab). */
  const setTyped = useCallback((text: string) => {
    setTypedState(text);
    setSuffix('');
  }, []);

  const offer = (text: string) => {
    const done = text && !composing.current ? completeRef.current(text) : null;
    setSuffix(done && done.length > text.length ? done.slice(text.length) : '');
  };

  /** The selected completion becomes ordinary text, with the caret after it. */
  const accept = (el: HTMLInputElement | null) => {
    const text = typed + suffixRef.current;
    setTypedState(text);
    setSuffix('');
    el?.setSelectionRange(text.length, text.length);
  };

  /** Takes the completion away; false when there was none. */
  const dismiss = useCallback(() => {
    if (!suffixRef.current) return false;
    setSuffix('');
    return true;
  }, []);

  return {
    /** What was typed, without the completion. */
    typed,
    /** What the field shows: what was typed, then the completion. */
    shown,
    suffix,
    setTyped,
    dismiss,
    props: {
      value: shown,
      onChange(e: React.ChangeEvent<HTMLInputElement>) {
        const el = e.target;
        const text = el.value;
        const ev = e.nativeEvent as InputEvent;
        setTypedState(text);
        const typing = !ev.inputType || ev.inputType === 'insertText';
        if (typing && !ev.isComposing && el.selectionStart === text.length) offer(text);
        else setSuffix('');
      },
      onCompositionStart() {
        composing.current = true;
      },
      onCompositionEnd(e: React.CompositionEvent<HTMLInputElement>) {
        composing.current = false;
        const el = e.currentTarget;
        if (el.selectionStart === el.value.length) offer(el.value);
      },
      onSelect(e: React.SyntheticEvent<HTMLInputElement>) {
        const el = e.currentTarget;
        if (suffixRef.current && !(el.selectionStart === typed.length && el.selectionEnd === shown.length)) accept(null);
      },
    },
    /** Tab, → and Esc. True when the key was used. Call it after the input method has had its say. */
    onKeyDown(e: KeyboardEvent<HTMLInputElement>): boolean {
      if (!suffixRef.current || e.altKey || e.ctrlKey || e.metaKey) return false;
      if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'ArrowRight' && !e.shiftKey)) {
        e.preventDefault();
        accept(e.currentTarget);
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSuffix('');
        return true;
      }
      return false;
    },
  };
}
