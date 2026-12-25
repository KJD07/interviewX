export interface MessagePart {
  type: "text" | "code";
  content: string;
}

// ``` on its own line (a language name may follow it) up to a closing ``` line.
// An unclosed block runs to the end, since reports show questions cut short.
const CODE_BLOCK = /(?:^|\n)[ \t]*```[ \t]*[\w+#.-]*[ \t]*\n([\s\S]*?)(?:\n?[ \t]*```[ \t]*(?=\n|$)|$)/g;

const CODE_SPOKEN_AS = "Take a look at the code on your screen.";

/** Split interviewer text into prose and the code marked with ``` lines. */
export function splitMessage(text: string): MessagePart[] {
  const source = text.replace(/\r\n?/g, "\n");
  const parts: MessagePart[] = [];
  const add = (type: MessagePart["type"], content: string) => {
    if (content.trim()) parts.push({ type, content });
  };
  let end = 0;
  for (const match of source.matchAll(CODE_BLOCK)) {
    add("text", source.slice(end, match.index).trim());
    add("code", match[1].trimEnd());
    end = match.index + match[0].length;
  }
  add("text", source.slice(end).trim());
  return parts;
}

/** What the interviewer's voice says: the prose, with code pointed to rather than read out. */
export function spokenText(text: string): string {
  const parts = splitMessage(text);
  const firstCode = parts.findIndex((part) => part.type === "code");
  if (firstCode === -1) return text;
  return parts
    .filter((part, index) => part.type === "text" || index === firstCode)
    .map((part) => (part.type === "code" ? CODE_SPOKEN_AS : part.content))
    .join("\n\n");
}
