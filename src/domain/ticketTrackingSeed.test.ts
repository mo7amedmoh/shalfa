import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeTicketText } from './ticketAnalysis';

const seedSql = readFileSync(
  new URL('../../supabase/migrations/202612020005_ticket_tracking_seed.sql', import.meta.url),
  'utf8',
);

describe('ticket tracking seed normalization', () => {
  it('stores normalized priority and layer-map keys', () => {
    const prioritySection = seedSql.match(
      /insert into public\.ticket_priorities[\s\S]*?on conflict do nothing;/,
    )?.[0];
    expect(prioritySection).toBeDefined();
    const priorities = [...prioritySection!.matchAll(/\(\s*'([^']*)'\s*,\s*'([^']*)'/g)];
    expect(priorities).toHaveLength(4);
    for (const [, key, sourceText] of priorities) {
      expect(key).toBe(normalizeTicketText(sourceText));
    }

    const layerRows = seedSql.match(/from \(values([\s\S]*?)\) as seed/)?.[1];
    expect(layerRows).toBeDefined();
    const entries = [...layerRows!.matchAll(
      /\(\s*'([^']*)'(?:\s*::\s*text)?\s*,\s*'([^']*)'(?:\s*::\s*text)?\s*,\s*'([^']*)'(?:\s*::\s*text)?/g,
    )].map(([, kind, rawKey, displayText]) => ({ kind, rawKey, displayText }));
    expect(entries).toHaveLength(30);

    const layer2SourceText = new Map([
      ['الصيانة', 'الصيانة'],
      ['اعمال الصيانة', 'أعمال الصيانة'],
      ['النظافة', 'النظافة'],
      ['اعمال النظافة', 'أعمال النظافة'],
      ['التكييف', 'التكييف'],
      ['التوريدات والتجهيزات', 'التوريدات والتجهيزات'],
    ]);
    for (const { kind, rawKey, displayText } of entries) {
      const sourceText = kind === 'layer2' ? layer2SourceText.get(rawKey) : displayText;
      expect(sourceText, `${kind}:${rawKey} has a source text`).toBeDefined();
      expect(rawKey, `${kind}:${rawKey}`).toBe(normalizeTicketText(sourceText!));
    }
  });

  it('keeps the requested plumbing and supply category mappings', () => {
    expect(seedSql).toContain(
      "('كفاءة خدمات توفر المياه للمباني', 'كفاءة خدمات توفر المياه للمباني', 5, 'maintenance')",
    );
    expect(seedSql).toContain(
      "('layer3', 'اعمال سباكة', 'أعمال سباكة', 'كفاءة دورات المياة', null, null)",
    );
    expect(seedSql).toContain(
      "('layer3', 'صيانة الاعمال الصحية', 'صيانة الأعمال الصحية', 'كفاءة دورات المياة', null, null)",
    );
    expect(seedSql).toContain(
      "('layer3', 'بلاغات صيانة الاعمال الصحية', 'بلاغات صيانة الاعمال الصحية', 'كفاءة دورات المياة', null, null)",
    );
    expect(seedSql).toContain(
      "('layer3', 'التوريدات والتجهيزات', 'التوريدات والتجهيزات', 'كفاءة خدمات توفر المياه للمباني', null, null)",
    );
    const layerRows = seedSql.match(/from \(values([\s\S]*?)\) as seed/)?.[1] ?? '';
    expect(layerRows).not.toContain("'كفاءة شبكة المياة'");
  });
});
