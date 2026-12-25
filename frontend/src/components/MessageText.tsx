import { splitMessage } from "@/lib/messageText";

/** Interviewer or question text: line breaks kept, ``` blocks shown as code. */
export default function MessageText({ text }: { text: string }) {
  return (
    <>
      {splitMessage(text).map((part, index) =>
        part.type === "code" ? (
          <pre
            key={index}
            tabIndex={0}
            aria-label="Code"
            className="my-2 max-w-full overflow-x-auto rounded-lg p-3 text-xs font-normal leading-relaxed"
            style={{ background: "var(--color-paper-2)", border: "1px solid var(--border-mid)", color: "var(--ink)" }}
          >
            <code>{part.content}</code>
          </pre>
        ) : (
          <span key={index} className="whitespace-pre-wrap break-words">{part.content}</span>
        ),
      )}
    </>
  );
}
