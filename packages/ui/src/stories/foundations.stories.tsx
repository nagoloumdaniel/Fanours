import type { Meta, StoryObj } from '@storybook/react-vite';

const meta: Meta = { title: 'Fondations' };
export default meta;

const COLORS = [
  'bg',
  'surface',
  'surface-secondary',
  'surface-elevated',
  'text',
  'text-muted',
  'primary',
  'cta-end',
  'accent',
  'link',
  'success',
  'warning',
  'error',
  'info',
  'neutral',
  'border',
  'border-input',
];

export const Couleurs: StoryObj = {
  render: () => (
    <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-4">
      {COLORS.map((name) => (
        <li key={name} className="rounded-lg border border-line bg-surface p-2">
          <div
            className="h-14 rounded-sm border border-line"
            style={{ background: `var(--color-${name})` }}
          />
          <code className="text-xs">--color-{name}</code>
        </li>
      ))}
    </ul>
  ),
};

export const RayonsEtOmbres: StoryObj = {
  render: () => (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {(['sm', 'md', 'lg', 'xl'] as const).map((size) => (
        <div
          key={size}
          className="bg-surface p-4 text-sm"
          style={{
            borderRadius: `var(--radius-${size})`,
            boxShadow: `var(--shadow-${size === 'xl' ? 'accent' : size})`,
          }}
        >
          rayon {size}
        </div>
      ))}
    </div>
  ),
};

export const Typographie: StoryObj = {
  render: () => (
    <div className="flex max-w-prose flex-col gap-6">
      <div lang="fr">
        <h1 className="m-0 text-3xl font-extrabold">Un peu de rose. Beaucoup de style.</h1>
        <p>Commandez en gros, comparez les paliers et suivez vos frais d’importation.</p>
      </div>
      <div lang="en">
        <h2 className="m-0 text-2xl">A little pink. A lot of style.</h2>
        <p>Order wholesale, compare price tiers and track import charges.</p>
      </div>
      <div lang="zh-CN">
        <h2 className="m-0 text-2xl">一点粉色，十足格调。</h2>
        <p>批量订购，比较阶梯价格，跟踪进口费用。</p>
      </div>
    </div>
  ),
};

export const Grilles: StoryObj = {
  render: () => (
    <div className="container-page">
      <div className="grid-products">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="rounded-lg border border-line bg-surface p-4 text-sm">
            Colonne {n}
          </div>
        ))}
      </div>
    </div>
  ),
};
