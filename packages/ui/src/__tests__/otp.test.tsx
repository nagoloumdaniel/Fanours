import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { OtpInput } from '../components/OtpInput.js';
import { expectNoViolations } from './axe.js';

function Harness({ error }: { readonly error?: string }) {
  const [value, setValue] = useState('');
  return (
    <>
      <OtpInput
        label="Code"
        value={value}
        onChange={setValue}
        digitLabel={(n, total) => `Chiffre ${n} sur ${total}`}
        {...(error ? { error } : {})}
      />
      <output>{value}</output>
    </>
  );
}

const boxes = () => screen.getAllByRole('textbox');
const result = () => screen.getByRole('status').textContent;

describe('OtpInput', () => {
  it('affiche six cases nommees et aucune violation', async () => {
    const { container } = render(<Harness error="Code incorrect" />);
    expect(boxes()).toHaveLength(6);
    expect(screen.getByRole('textbox', { name: 'Chiffre 6 sur 6' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Code incorrect');
    await expectNoViolations(container);
  });

  it('avance a la saisie et recule a l effacement', async () => {
    render(<Harness />);
    await userEvent.click(boxes()[0]!);
    await userEvent.keyboard('12a3');
    expect(result()).toBe('123');
    expect(boxes()[3]).toHaveFocus();
    await userEvent.keyboard('{Backspace}');
    expect(result()).toBe('12');
    expect(boxes()[2]).toHaveFocus();
  });

  it('remplace un chiffre deja saisi', async () => {
    render(<Harness />);
    await userEvent.click(boxes()[0]!);
    await userEvent.keyboard('123');
    await userEvent.click(boxes()[1]!);
    await userEvent.keyboard('9');
    expect(result()).toBe('193');
  });

  it('repartit un code colle', () => {
    render(<Harness />);
    fireEvent.paste(boxes()[3]!, { clipboardData: { getData: () => '12 34 56' } });
    expect(result()).toBe('123456');
  });
});
