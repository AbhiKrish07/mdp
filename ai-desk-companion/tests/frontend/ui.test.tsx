import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRobotControls } from '@desk/simulation-client';
import { Query, Slider } from '@desk/ui';

describe('Slider', () => {
  it('commits typed values on Enter', () => {
    const commit = vi.fn();
    render(<Slider label="Angle" value={0} min={-10} max={10} onCommit={commit} />);
    const box = screen.getByLabelText('Angle value');
    fireEvent.change(box, { target: { value: '7' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(commit).toHaveBeenCalledWith(7);
  });
});

describe('keyboard scoping', () => {
  it('ignores keys typed into inputs and handles them on the control region', () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetcher);
    function Region() {
      const { handlers } = useRobotControls(() => {});
      return <div data-testid="region" tabIndex={0} {...handlers}><input aria-label="note" /></div>;
    }
    render(<><Region /><input aria-label="outside" /></>);
    fireEvent.keyDown(screen.getByLabelText('outside'), { code: 'Digit4' });
    fireEvent.keyDown(screen.getByLabelText('note'), { code: 'Digit4' });
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('region'), { code: 'Digit4' });
    expect(fetcher).toHaveBeenCalledWith('/api/gestures/point', expect.anything());
  });
});

describe('Query states', () => {
  const base = { refetch: () => {} };
  it('shows loading, error and empty states', () => {
    const { rerender } = render(<Query q={{ ...base, data: undefined, error: null, isPending: true }}>{() => 'data'}</Query>);
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    rerender(<Query q={{ ...base, data: undefined, error: new Error('offline'), isPending: false }}>{() => 'data'}</Query>);
    expect(screen.getByRole('alert')).toHaveTextContent('offline');
    rerender(<Query q={{ ...base, data: [] as number[], error: null, isPending: false }} empty="nothing">{() => 'data'}</Query>);
    expect(screen.getByText('nothing')).toBeInTheDocument();
  });
});
