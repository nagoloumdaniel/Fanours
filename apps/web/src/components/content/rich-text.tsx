import { parseContent, type Inline } from '@fanours/domain';

const inline = (parts: readonly Inline[]) =>
  parts.map((part, index) =>
    part.href ? (
      <a key={index} href={part.href} rel="noopener noreferrer" className="text-link underline">
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );

/** Texte éditorial rendu en éléments React : le contenu saisi n'est jamais du HTML. */
export function RichText({ body }: { readonly body: string }) {
  return (
    <div className="flex flex-col gap-4 break-words">
      {parseContent(body).map((block, index) => {
        if (block.kind === 'heading') {
          return (
            <h2 key={index} className="m-0 mt-4 text-xl">
              {inline(block.content)}
            </h2>
          );
        }
        if (block.kind === 'list') {
          return (
            <ul key={index} className="m-0 flex flex-col gap-1 ps-6">
              {block.items.map((item, at) => (
                <li key={at}>{inline(item)}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="m-0 whitespace-pre-line">
            {inline(block.content)}
          </p>
        );
      })}
    </div>
  );
}
