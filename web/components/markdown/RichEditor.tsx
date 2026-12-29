import { Extension, InputRule, type Editor, type JSONContent, type Range } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, ReactRenderer, useEditor } from "@tiptap/react";
import { Suggestion, type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useRef } from "react";
import { filterBlocks, type BlockId, type BlockItem } from "../../lib/markdown-blocks.ts";
import { documentExtensions, parseMarkdown, serializeMarkdown } from "../../lib/markdown-doc.ts";
import { SlashMenu, type SlashMenuHandle } from "./SlashMenu.tsx";

/** Ganti `/ketikan` dengan blok yang dipilih. */
function applyBlock(editor: Editor, range: Range, id: BlockId): void {
  const chain = editor.chain().focus().deleteRange(range);
  switch (id) {
    case "paragraph":
      chain.setParagraph();
      break;
    case "bulletList":
      if (!editor.isActive("bulletList")) chain.toggleBulletList();
      break;
    case "orderedList":
      if (!editor.isActive("orderedList")) chain.toggleOrderedList();
      break;
    case "taskList":
      if (!editor.isActive("taskList")) chain.toggleTaskList();
      break;
    case "blockquote":
      if (!editor.isActive("blockquote")) chain.setBlockquote();
      break;
    case "heading1":
      chain.setHeading({ level: 1 });
      break;
    case "heading2":
      chain.setHeading({ level: 2 });
      break;
    case "heading3":
      chain.setHeading({ level: 3 });
      break;
    case "codeBlock":
      chain.setCodeBlock();
      break;
    case "table":
      chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true });
      break;
    case "divider":
      chain.setHorizontalRule();
      break;
  }
  chain.run();
}

/** Menu `/`: daftar blok mengambang di bawah kursor, dirender di `body`. */
const SlashCommand = Extension.create({
  name: "slashCommand",

  addProseMirrorPlugins() {
    return [
      Suggestion<BlockItem, BlockItem>({
        editor: this.editor,
        char: "/",
        allowSpaces: false,
        placement: "bottom-start",
        flip: true,
        offset: { mainAxis: 6 },
        floatingUi: { strategy: "fixed" },
        // Di blok kode, "/" adalah isi kode.
        allow: ({ state, range }) => state.doc.resolve(range.from).parent.type.name !== "codeBlock",
        items: ({ query }) => filterBlocks(query),
        command: ({ editor, range, props }) => applyBlock(editor, range, props.id),
        render: () => {
          let menu: ReactRenderer<SlashMenuHandle> | undefined;
          let unmount: (() => void) | undefined;
          const menuProps = (props: SuggestionProps<BlockItem, BlockItem>) => ({ items: props.items, command: props.command });
          return {
            onStart: (props) => {
              menu = new ReactRenderer(SlashMenu, { props: menuProps(props), editor: props.editor });
              menu.element.style.zIndex = "60";
              unmount = props.mount(menu.element as HTMLElement);
            },
            onUpdate: (props) => menu?.updateProps(menuProps(props)),
            onKeyDown: ({ event }: SuggestionKeyDownProps) => menu?.ref?.onKeyDown(event) ?? false,
            onExit: () => {
              unmount?.();
              menu?.element.remove();
              menu?.destroy();
              menu = undefined;
              unmount = undefined;
            },
          };
        },
      }),
    ];
  },
});

/**
 * Mengetik `- [ ] ` seperti di Markdown menghasilkan butir centang. Bawaan TipTap hanya mengenali `[ ] ` di paragraf
 * biasa; setelah `- ` paragrafnya sudah menjadi butir daftar, jadi `[ ]` tertinggal sebagai teks.
 */
const TaskShortcut = Extension.create({
  name: "taskShortcut",

  addInputRules() {
    return [
      new InputRule({
        find: /^\[( |x|X)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const from = state.doc.resolve(range.from);
          const inBullet = from.depth >= 2 && from.node(-1).type.name === "listItem" && from.node(-2).type.name === "bulletList";
          if (!inBullet) return null;
          const steps = chain().deleteRange(range).toggleTaskList();
          if (match[1] !== " ") steps.updateAttributes("taskItem", { checked: true });
          steps.run();
          return undefined;
        },
      }),
    ];
  },
});

/** Di bawah ini, penulisan ulang ke Markdown cukup cepat untuk dijalankan di setiap ketikan. */
const SYNC_BUDGET_MS = 8;
const SLOW_DELAY_MS = 200;

/**
 * Editor Markdown langsung-jadi (TipTap). `initial` hanya dibaca saat dipasang; untuk mengganti isinya dari luar,
 * pasang ulang lewat `key`.
 *
 * `onChange` baru dipanggil setelah isi benar-benar disunting, jadi sekadar membuka dokumen tidak menulis ulang
 * teksnya. Untuk dokumen besar pemanggilannya ditunda sebentar, dan selalu dituntaskan saat fokus pergi atau editor
 * dilepas.
 */
export function RichEditor({
  initial,
  onChange,
  ariaLabel,
  placeholder = "Ketik / untuk menyisipkan blok",
  autoFocus = false,
}: {
  initial: string;
  onChange: (markdown: string) => void;
  ariaLabel: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pending = useRef<{ doc?: JSONContent; timer?: number; cost: number }>({ cost: 0 });

  const flush = () => {
    const state = pending.current;
    window.clearTimeout(state.timer);
    state.timer = undefined;
    if (!state.doc) return;
    const doc = state.doc;
    state.doc = undefined;
    const started = performance.now();
    const markdown = serializeMarkdown(doc);
    state.cost = performance.now() - started;
    onChangeRef.current(markdown);
  };

  const editor = useEditor({
    extensions: [...documentExtensions(), Placeholder.configure({ placeholder, showOnlyCurrent: true }), SlashCommand, TaskShortcut],
    content: parseMarkdown(initial),
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: {
        class: "markdown md-editor",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": ariaLabel,
        spellcheck: "false",
      },
    },
    onUpdate: ({ editor: current, transaction }) => {
      if (!transaction.docChanged) return;
      const state = pending.current;
      state.doc = current.getJSON();
      if (state.cost <= SYNC_BUDGET_MS) flush();
      else {
        window.clearTimeout(state.timer);
        state.timer = window.setTimeout(flush, SLOW_DELAY_MS);
      }
    },
    onBlur: flush,
  });

  // Ketikan terakhir tidak boleh hilang saat pindah tab atau ganti mode.
  useEffect(() => flush, []);

  return <EditorContent editor={editor} />;
}

export { isRichSafe } from "../../lib/markdown-doc.ts";
