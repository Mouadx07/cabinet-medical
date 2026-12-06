import { fr } from '../../i18n/fr';
import { ReimbursementRuleFormPage } from './reimbursement-rule-form.page';
import { PageHarness } from './testing/page-harness';
import { aPage, aRule, anAct } from './testing/settings-fixtures';

const text = fr.pages.settings.rules;
const LIST = '/api/settings/reimbursement-rules';
const ONE = `${LIST}/rule-1`;
const ACTS = '/api/settings/acts';
const NAME = 'CS — CNSS';

describe('ReimbursementRuleFormPage (EF-64, D-60, RG-26)', () => {
  let page: PageHarness<ReimbursementRuleFormPage>;

  async function render(id: string, rule = aRule()): Promise<void> {
    page = new PageHarness(ReimbursementRuleFormPage);
    await page.render({ id });
    page.backend
      .expectOne((request) => request.url === ACTS)
      .flush(
        aPage([anAct(), anAct({ id: 'act-2', code: 'OLD', label: 'Ancien', is_active: false })]),
      );
    if (id !== 'new') {
      page.backend.expectOne({ method: 'GET', url: ONE }).flush(rule);
    }
    await page.done();
  }

  afterEach(() => page.verify());

  it('test_ef64_create_rule_with_base_rates_and_to_verify_flag', async () => {
    await render('new');
    const organisms = [...page.root.querySelectorAll('#rule-organism option')].map((o) =>
      o.textContent?.trim(),
    );
    expect(organisms).toEqual([
      text.chooseOrganism,
      'CNSS',
      'CNOPS',
      'AMO Tadamon',
      'Assurance privée',
    ]);
    const acts = [...page.root.querySelectorAll('#rule-act option')].map((o) => o.textContent);
    expect(acts.some((label) => label?.includes('OLD'))).toBe(false); // inactive act hidden
    page.type('#rule-act', 'act-1');
    page.type('#rule-organism', 'CNOPS');
    page.type('#rule-base', '80');
    page.type('#rule-rate', '80');
    page.type('#rule-ald_rate', '100');
    await page.click('[data-testid="rule-to-verify-input"]');
    expect(page.root.querySelector('[data-testid="rule-to-verify"]')?.textContent).toContain(
      text.toVerifyBanner,
    );
    await page.save();
    const request = page.backend.expectOne({ method: 'POST', url: LIST });
    expect(request.request.body).toEqual({
      act: 'act-1',
      organism: 'CNOPS',
      base: '80.00',
      rate: '80.00',
      ald_rate: '100.00',
      to_verify: true,
    });
    request.flush(aRule({ id: 'rule-9', organism: 'CNOPS' }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.created('CS — CNOPS'));
    expect(page.navigate).toHaveBeenCalledWith('/apps/settings/remboursements/rule-9', {
      replaceUrl: true,
    });
  });

  it('test_ef64_rate_must_be_between_0_and_100', async () => {
    await render('new');
    page.type('#rule-act', 'act-1');
    page.type('#rule-organism', 'CNSS');
    page.type('#rule-base', '80');
    page.type('#rule-rate', '120');
    page.type('#rule-ald_rate', '100,001');
    await page.save();
    page.backend.expectNone(LIST);
    expect(page.text('#rule-rate-error')).toBe(text.rateError);
    expect(page.text('#rule-ald_rate-error')).toBe(text.rateError);
  });

  it('test_ef64_duplicate_rule_shows_the_server_message_on_organism', async () => {
    await render('new');
    page.type('#rule-act', 'act-1');
    page.type('#rule-organism', 'CNSS');
    page.type('#rule-base', '80');
    page.type('#rule-rate', '70');
    page.type('#rule-ald_rate', '100');
    await page.save();
    const message = 'Une règle existe déjà pour cet acte et cet organisme : modifiez-la.';
    page.backend.expectOne({ method: 'POST', url: LIST }).flush(
      {
        code: 'validation_error',
        message: 'Données invalides.',
        fields: { organism: [message] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await page.done();
    expect(page.text('#rule-organism-error')).toBe(message);
  });

  it('test_ef64_default_rule_shows_to_verify_and_edit_clears_it_with_version', async () => {
    await render('rule-1');
    expect(page.text('[data-testid="rule-heading"]')).toBe(NAME);
    expect(page.root.querySelector('[data-testid="rule-to-verify"]')).not.toBeNull();
    expect(page.root.querySelector<HTMLInputElement>('#rule-rate')?.value).toBe('70,00');
    page.type('#rule-rate', '75');
    await page.click('[data-testid="rule-to-verify-input"]');
    expect(page.root.querySelector('[data-testid="rule-to-verify"]')).toBeNull();
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({
      act: 'act-1',
      organism: 'CNSS',
      base: '80.00',
      rate: '75.00',
      ald_rate: '100.00',
      to_verify: false,
      version: 1,
    });
    request.flush(aRule({ rate: '75.00', to_verify: false, version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.saved(NAME));
  });

  it('test_ef64_rule_is_deactivated_after_a_confirmation_naming_it', async () => {
    await render('rule-1');
    const inactive = [
      ...page.root.querySelectorAll<HTMLButtonElement>('mc-status-control button'),
    ].find((button) => button.textContent?.includes('Inactif'));
    inactive?.click();
    await page.done();
    expect(document.body.textContent).toContain(text.statusAction.inactive.heading(NAME));
    (document.querySelector('[data-testid="action-confirm"]') as HTMLButtonElement).click();
    await page.done();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({ is_active: false, version: 1 });
    request.flush(aRule({ is_active: false, version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.statusAction.inactive.done(NAME));
  });
});
