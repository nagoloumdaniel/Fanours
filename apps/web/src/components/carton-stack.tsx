/** Trois paliers de cartons : plus la commande est grosse, plus la pile monte. */
export function CartonStack({ className }: { readonly className?: string }) {
  const cartons = [
    [16, 150],
    [116, 150],
    [116, 88],
    [216, 150],
    [216, 88],
    [216, 26],
  ] as const;
  return (
    <svg viewBox="0 0 320 224" aria-hidden="true" className={className}>
      {cartons.map(([x, y], index) => (
        <g key={`${x}-${y}`}>
          <rect
            x={x}
            y={y}
            width="92"
            height="56"
            rx="8"
            className="fill-surface stroke-line-strong"
          />
          {/* Un seul ruban rose : l'accent. */}
          <rect
            x={x + 36}
            y={y}
            width="20"
            height="22"
            className={index === cartons.length - 1 ? 'fill-primary' : 'fill-surface-secondary'}
          />
          <path
            d={`M${x + 14} ${y + 42}h28`}
            className="stroke-line-strong"
            strokeLinecap="round"
          />
        </g>
      ))}
      <path d="M4 214h312" className="stroke-line-strong" strokeLinecap="round" />
    </svg>
  );
}
