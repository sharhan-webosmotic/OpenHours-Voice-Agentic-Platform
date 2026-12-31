import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Cell, Row, Table } from './Table';

/**
 * jsdom does no layout, so this cannot measure the page. It pins the arrangement the browser
 * check at 768px proved: the box that scrolls is also the one that positions, so an `sr-only`
 * label in a cell is clipped by the card instead of widening the page.
 */
describe('Table', () => {
  it('keeps absolutely positioned labels inside the box that scrolls', () => {
    render(
      <Table caption="Synthetic rows" head={['Name', 'Profile']}>
        <Row>
          <Cell>Test Patient 1</Cell>
          <Cell>
            <span className="sr-only">View profile</span>
          </Cell>
        </Row>
      </Table>,
    );

    const label = screen.getByText('View profile');
    const scroller = label.closest('.overflow-x-auto');
    const positioned = label.parentElement?.closest('.relative, .absolute, .fixed, .sticky');

    expect(scroller).not.toBeNull();
    expect(positioned).not.toBeNull();
    expect(scroller?.contains(positioned ?? null)).toBe(true);
  });
});
