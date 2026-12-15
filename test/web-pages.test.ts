import { describe, expect, it } from 'vitest';
import { isPolicySlug, POLICY_SLUGS, policyBody, policyTitle } from '../src/web/policies';

const vars = { brand: 'Plus Store X', support: '@helpdesk' };

describe('store policy pages', () => {
  it('knows only its pages', () => {
    expect(POLICY_SLUGS).toEqual(['privacy', 'terms', 'refund']);
    expect(isPolicySlug('terms')).toBe(true);
    expect(isPolicySlug('__proto__')).toBe(false);
    expect(policyTitle('refund', 'ar')).toBe('سياسة الاسترداد والضمان');
  });

  it('fills the built-in text with the store name and support', () => {
    for (const slug of POLICY_SLUGS) {
      for (const lang of ['en', 'ar'] as const) {
        const body = policyBody(slug, lang, {}, vars);
        expect(body).not.toMatch(/\{brand\}|\{support\}/);
        expect(body).toContain('@helpdesk');
        expect(body).toMatch(/^## /m);
      }
    }
    expect(policyBody('privacy', 'en', {}, vars)).toContain('Plus Store X sells');
  });

  it("uses the owner's own text, in the other language if only one is written", () => {
    const custom = { terms_en: '  Our own terms, ask {support}.  ', terms_ar: '' };
    expect(policyBody('terms', 'en', custom, vars)).toBe('Our own terms, ask @helpdesk.');
    expect(policyBody('terms', 'ar', custom, vars)).toBe('Our own terms, ask @helpdesk.');
    expect(policyBody('privacy', 'en', custom, vars)).toContain('## What we collect');
  });
});
