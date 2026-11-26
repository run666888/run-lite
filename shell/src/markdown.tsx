import type { ReactNode } from "react";

function tokens(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) {
      nodes.push(<code key={`${keyPrefix}-c${index}`}>{token.slice(1, -1)}</code>);
    } else {
      nodes.push(<strong key={`${keyPrefix}-b${index}`}>{token.slice(2, -2)}</strong>);
    }
    last = match.index + token.length;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function rich(text: string, keyPrefix: string) {
  const lines = text.split("\n");
  const nodes: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index) nodes.push(<br key={`${keyPrefix}-br${index}`} />);
    nodes.push(...tokens(line, `${keyPrefix}-${index}`));
  });
  return nodes;
}

function TextBlock({ text, id }: { text: string; id: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const nodes: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: string[] | null = null;
  let listKind: "ul" | "ol" | null = null;

  function flushParagraph() {
    if (!paragraph.length) return;
    const body = paragraph.join("\n");
    paragraph = [];
    if (!body.trim()) return;
    nodes.push(<p key={`${id}-p${nodes.length}`}>{rich(body, `${id}-p${nodes.length}`)}</p>);
  }

  function flushList() {
    if (!list || !listKind) return;
    const items = list;
    const Tag = listKind;
    list = null;
    listKind = null;
    nodes.push(
      <Tag key={`${id}-l${nodes.length}`}>
        {items.map((item, index) => (
          <li key={index}>{rich(item, `${id}-li${index}`)}</li>
        ))}
      </Tag>,
    );
  }

  for (const line of lines) {
    const bullet = line.match(/^\s*[-*]\s+(.+)/);
    const ordered = line.match(/^\s*\d+\.\s+(.+)/);
    if (bullet || ordered) {
      flushParagraph();
      const kind = bullet ? "ul" : "ol";
      if (listKind && listKind !== kind) flushList();
      listKind = kind;
      list ??= [];
      list.push((bullet ?? ordered)![1]);
    } else if (!line.trim()) {
      flushList();
      flushParagraph();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushList();
  flushParagraph();
  return nodes;
}

export function Markdown({ text }: { text: string }) {
  const parts = text.replace(/\r\n/g, "\n").split("```");
  return (
    <div className="prose md">
      {parts.map((part, index) => {
        if (index % 2 === 1) {
          const newline = part.indexOf("\n");
          const code = newline === -1 ? part : part.slice(newline + 1);
          if (!code.trim()) return null;
          return (
            <pre key={index}>
              <code>{code.replace(/\n$/, "")}</code>
            </pre>
          );
        }
        if (!part.trim()) return null;
        return <TextBlock key={index} id={`b${index}`} text={part} />;
      })}
    </div>
  );
}
