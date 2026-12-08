import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReportPercentDonut } from './reportKit';

describe('ReportPercentDonut', () => {
  it('renders the fixed SVG variant at 120 by 120 pixels', () => {
    const markup = renderToStaticMarkup(
      createElement(ReportPercentDonut, {
        value: 95.8,
        label: 'نسبة الالتزام',
        formatValue: (value) => `${value}%`,
        fixedSvg: true,
      }),
    );

    expect(markup).toContain('<svg');
    expect(markup).toContain('width="120"');
    expect(markup).toContain('height="120"');
    expect(markup).toContain('viewBox="0 0 120 120"');
  });
});
