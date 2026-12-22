import { El, el } from './element.mjs';

export const v_flex = el('v_flex');
export const h_flex = el('h_flex');

class FieldState {
  constructor(options = {}) { this.text = options.value ?? ''; this.listeners = {}; this.focused = false; }
  static new(options) { return new this(options); }
  on(event, fn) { this.listeners[event] = fn; return this; }
  emit(event, e, cx) { return this.listeners[event]?.(e, cx); }
  value() { return this.text; }
  set_value(v) { this.text = String(v); }
  replace(v) { this.text += v; }
  selected_range() { return { start: this.text.length, end: this.text.length }; }
  set_auto_grow() {}
  focus() { this.focused = true; }
}
export class InputState extends FieldState {}
export class TextareaState extends FieldState {}

export class EditorState extends FieldState {
  constructor(options) { super(options); this.options = options; this.released = false; }
  release() { this.released = true; return true; }
}

export const Editor = { new: (state) => new El('editor', [state]) };
export const Input = { new: (state) => new El('input', [state]) };
export const Textarea = { new: (state) => new El('textarea', [state]) };
export const TextView = { markdown: (id, source) => new El('markdown', [id, source]) };
export const ScrollHandle = { new: () => ({ scroll_to_item() {}, scroll_to_bottom() {} }) };
