import { expect, test } from '@playwright/test';
import { countBrightPixels, decodePng } from './png.js';

test.describe('launcher and demo workspace', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(
      'https://api.github.com/repos/FlamingWater35/subtitle-agent/releases/latest',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            tag_name: 'v1.2.0',
            html_url: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v1.2.0',
            body: '',
            published_at: '2026-12-16T00:00:00Z',
          }),
        }),
    );
  });

  test('opens the demo project with an exact libass preview', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: /subtitles that sit on the frame, not near it/i }),
    ).toBeVisible();
    await expect(page.getByText('No upload · No telemetry')).toBeVisible();

    await page.getByRole('button', { name: /open the demo project/i }).click();
    await expect(page.locator('.workspace')).toBeVisible();
    // Force the video/JASSUB subtree off the Windows DirectComposition overlay path.
    await expect(page.locator('.stage')).toHaveCSS('filter', 'opacity(0.999)');
    await expect(page.locator('.editor-toolbar__count')).toContainText('13 lines');
    await expect(page.locator('.grid__row')).toHaveCount(13);
    await expect(page.getByText('LIBASS', { exact: true })).toBeVisible();
    await expect(page.locator('canvas.stage__jassub')).toHaveCount(1);
    await expect(page.getByText('PLATFORM 3', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Demo project', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Snap to speech/i })).toBeDisabled();
  });

  test('edits a line, undoes it, and redoes it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const row = page.locator('.grid__row', { hasText: 'Then why' });
    await row.click();
    const editor = page.getByRole('textbox', { name: /Text \/ override tags/ });
    await expect(editor).toBeVisible();
    await editor.fill('Then why does it sound like goodbye?');
    await expect(row).toContainText('Then why does it sound like goodbye?');

    await page.keyboard.press('Control+z');
    await expect(row).toContainText('Then why does it feel like you are saying goodbye?');

    await page.keyboard.press('Control+Shift+z');
    await expect(row).toContainText('Then why does it sound like goodbye?');
  });

  test('updates the libass preview in place when a line changes', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');
    await expect(page.getByText('LIBASS', { exact: true })).toBeVisible();
    await expect(page.locator('canvas.stage__jassub')).toHaveCount(1);

    const wave = page.locator('.wave').first();
    const box = await wave.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.click(box.x + box.width * (11.5 / 41.5), box.y + box.height / 2);
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      (globalThis as { __previewCanvas?: Element }).__previewCanvas =
        document.querySelector('canvas.stage__jassub') ?? undefined;
    });
    const before = await page.locator('.stage').screenshot();

    const row = page.locator('.grid__row', { hasText: 'Then why' });
    await row.click();
    const editor = page.getByRole('textbox', { name: /Text \/ override tags/ });
    await editor.fill('Then why are you leaving?');
    await expect(row).toContainText('Then why are you leaving?');
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.querySelector('canvas.stage__jassub') ===
            (globalThis as { __previewCanvas?: Element }).__previewCanvas,
        ),
      )
      .toBe(true);
    await expect
      .poll(async () => (await page.locator('.stage').screenshot()).equals(before))
      .toBe(false);
  });

  test('opens export and settings dialogs from the workspace', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    await page.getByRole('button', { name: /^Export$/ }).click();
    await expect(page.getByRole('heading', { name: 'Export subtitles' })).toBeVisible();
    await expect(page.locator('.modal')).toContainText('UTF-8');
    await page.getByRole('button', { name: /Video \+ subtitles/ }).click();
    await expect(page.getByRole('heading', { name: 'Export video with subtitles' })).toBeVisible();
    await expect(page.getByText('Burned in', { exact: false })).toHaveCount(0);
    await expect(page.getByText('No source video is linked', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export MKV/ })).toBeDisabled();
    await page.getByRole('button', { name: /Subtitle file/ }).click();
    await expect(page.getByRole('heading', { name: 'Export subtitles' })).toBeVisible();
    await page.getByRole('button', { name: /^Cancel$/ }).click();

    await page.locator('.topbar .icon-btn[aria-label="Settings"]').click();
    await expect(page.getByRole('heading', { name: 'Agent connection' })).toBeVisible();
    await expect(page.locator('.modal').getByText('Google Gemini', { exact: true }).first()).toBeVisible();
    const fetchModels = page.locator('.modal').getByRole('button', { name: /Fetch models/i });
    await expect(fetchModels).toBeVisible();
    await expect(fetchModels).toBeDisabled();
    await expect(page.locator('#settings-model')).toHaveValue('');
    await expect(page.locator('.modal').getByRole('button', { name: /Test vision/i })).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: /Auto-approve destructive edits/i }),
    ).not.toBeChecked();
    const guard = page.getByRole('checkbox', { name: /Enable run guard/i });
    const guardSlider = page.getByRole('slider', { name: 'Maximum agent steps per run' });
    await expect(guard).toBeChecked();
    await expect(guardSlider).toHaveValue('150');
    await expect(guardSlider).toHaveAttribute('max', '300');
    await guard.uncheck();
    await expect(guardSlider).toBeDisabled();
    await guard.check();
    await expect(guardSlider).toBeEnabled();
  });

  test('shows an update indicator and a release link when self-update is unavailable', async ({
    page,
    context,
  }) => {
    await page.route(
      'https://api.github.com/repos/FlamingWater35/subtitle-agent/releases/latest',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            tag_name: 'v2.0.0',
            html_url: 'https://github.com/FlamingWater35/subtitle-agent/releases/tag/v2.0.0',
            body: 'A newer release',
            published_at: '2026-12-17T00:00:00Z',
          }),
        }),
    );
    await context.route('https://github.com/FlamingWater35/subtitle-agent/releases/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Release</title>' }),
    );

    await page.goto('/');
    const settingsButton = page.locator('.topbar .icon-btn[aria-label="Provider settings"]');
    await expect(settingsButton).toHaveAttribute('data-update-available', 'true');
    await settingsButton.click();
    await expect(page.getByRole('heading', { name: 'Agent connection' })).toBeVisible();

    const updateSection = page.getByTestId('updater-section');
    await expect(updateSection).toContainText('Version 2.0.0 is available');
    await expect(updateSection.getByRole('button', { name: /View release/ })).toBeVisible();
    await expect(updateSection.getByRole('button', { name: /Update to/ })).toHaveCount(0);
    await expect(updateSection).toContainText('Automatic updates are not available');

    const popupPromise = context.waitForEvent('page');
    await updateSection.getByRole('button', { name: /View release/ }).click();
    const popup = await popupPromise;
    await expect.poll(() => popup.url()).toContain('/releases/tag/v2.0.0');
    await popup.close();
  });

  test('transport controls and keyboard shortcuts respond', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    await page.locator('body').click({ position: { x: 600, y: 40 } });
    const play = page.getByRole('button', { name: 'Play', exact: true });
    await play.click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(page.locator('#agent-prompt')).toBeFocused();
    await page.keyboard.press('Escape');
  });

  test('keeps transport controls below the video and wraps the quick actions', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const stage = await page.locator('.stage').boundingBox();
    const controls = await page.locator('.stage__controls').boundingBox();
    expect(stage).not.toBeNull();
    expect(controls).not.toBeNull();
    if (!stage || !controls) return;
    expect(controls.y).toBeGreaterThanOrEqual(stage.y + stage.height - 1);

    const bar = page.locator('.quickbar');
    const box = await bar.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const layout = await bar.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      flexWrap: getComputedStyle(element).flexWrap,
      overflowX: getComputedStyle(element).overflowX,
    }));
    expect(layout.flexWrap).toBe('wrap');
    expect(layout.overflowX).toBe('visible');
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);

    const buttons = bar.locator('button');
    const count = await buttons.count();
    expect(count).toBeGreaterThan(5);
    for (let index = 0; index < count; index += 1) {
      const button = await buttons.nth(index).boundingBox();
      expect(button).not.toBeNull();
      if (!button) continue;
      expect(button.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(button.y + button.height).toBeLessThanOrEqual(box.y + box.height + 1);
    }
  });

  test('collapses quick prompts and fills the composer with the combined translation template', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const panel = page.locator('#quick-prompts-panel');
    await expect(panel.locator('.template')).toHaveCount(7);
    await page.getByRole('button', { name: 'Collapse quick prompts' }).click();
    await expect(panel).toHaveCount(0);
    const expand = page.getByRole('button', { name: 'Expand quick prompts' });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expand.click();
    await expect(panel).toBeVisible();

    const combined = panel.locator('.template', { hasText: 'Translate and style everything' });
    await expect(combined).toBeVisible();
    await combined.click();
    const prompt = page.locator('#agent-prompt');
    await expect(prompt).toHaveValue(/on-screen label/);
    await expect(prompt).toHaveValue(/apply_ass_typesetting/);
  });

  test('shows retry progress, then a persistent error with a working retry action', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'subtitle-agent:provider:v1',
        JSON.stringify({
          config: {
            id: 'fake-custom-provider',
            name: 'Fake provider',
            preset: 'custom',
            baseUrl: 'https://fake-provider.test/v1',
            apiKeyRef: 'provider:custom:key',
            modelId: 'fake-vision',
            capabilities: {
              vision: true,
              toolCalling: true,
              maxContextTokens: 32_000,
              maxImagesPerTurn: 4,
            },
          },
          maxSteps: 150,
          autoApproveDestructive: false,
          runGuardEnabled: true,
        }),
      );
    });

    let mode: 'retry' | 'fail' | 'success' | 'recover' = 'retry';
    let chatRequests = 0;
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-expose-headers': 'retry-after',
    };
    await page.route('https://fake-provider.test/**', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      chatRequests += 1;
      if (mode === 'retry') {
        mode = 'success';
        await route.fulfill({
          status: 429,
          headers: { ...corsHeaders, 'content-type': 'application/json', 'retry-after': '2' },
          body: JSON.stringify({ error: { message: 'busy' } }),
        });
        return;
      }
      if (mode === 'fail') {
        await route.fulfill({
          status: 401,
          headers: { ...corsHeaders, 'content-type': 'application/json' },
          body: JSON.stringify({ error: { message: 'invalid key' } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { ...corsHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          choices: [
            {
              message: { content: mode === 'recover' ? 'Recovered after retry.' : 'All set.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');
    await page.locator('.topbar .icon-btn[aria-label="Settings"]').click();
    await page.locator('#settings-key').fill('test-key');
    await page.getByRole('button', { name: 'Save configuration' }).click();
    await expect(page.locator('.modal')).toHaveCount(0);

    await page.locator('#agent-prompt').fill('Say hello');
    await page.getByRole('button', { name: 'Send message' }).click();
    const retryNotice = page.getByTestId('agent-retry');
    await expect(retryNotice).toBeVisible();
    await expect(retryNotice).toContainText('Retrying request in 2.0s');
    await expect(retryNotice).toContainText('Attempt 2 of 4');
    await expect(retryNotice).toContainText('Rate limited');
    await expect(page.locator('.chat')).toContainText('All set.');
    await expect(retryNotice).toHaveCount(0);
    expect(chatRequests).toBe(2);

    mode = 'fail';
    await page.locator('#agent-prompt').fill('This one should fail');
    await page.getByRole('button', { name: 'Send message' }).click();
    const errorNotice = page.getByTestId('agent-error');
    await expect(errorNotice).toBeVisible();
    await expect(errorNotice).toContainText('Request failed');
    await expect(errorNotice).toContainText('Authentication failed');
    const retryButton = errorNotice.getByRole('button', { name: 'Retry' });
    await expect(retryButton).toBeVisible();
    expect(chatRequests).toBe(3);

    mode = 'recover';
    await retryButton.click();
    await expect(page.locator('.chat')).toContainText('Recovered after retry.');
    await expect(errorNotice).toHaveCount(0);
    expect(chatRequests).toBe(4);
  });

  test('drags a positioned sign on the libass stage', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    await page.locator('.grid__row', { hasText: 'PLATFORM 3' }).click();
    const handle = page.locator('.pos-editor__handle');
    await expect(handle).toBeVisible();
    // Clicking a focusable row can scroll the workspace; keep the stage in view so
    // the handle is measured at the position a user would actually grab.
    await page.locator('.main-scroll').evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.waitForTimeout(100);
    const editor = page.getByRole('textbox', { name: /Text \/ override tags/ });
    const before = await editor.inputValue();
    const box = await handle.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 70, box.y + 35, { steps: 6 });
    await page.mouse.up();
    await expect(editor).not.toHaveValue(before);
    await expect(editor).toHaveValue(/\\pos\(/);
  });

  test('hides position handles while scrubbing and restores them on release', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    await page.locator('.grid__row', { hasText: 'PLATFORM 3' }).click();
    await expect(page.locator('.pos-editor__handle')).toBeVisible();

    const scrub = page.getByRole('slider', { name: 'Playhead' });
    const box = await scrub.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 10 });
    await expect(page.locator('.pos-editor__handle')).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator('.pos-editor__handle')).toBeVisible();
  });

  test('scrubbing holds a stable draft until release', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const scrub = page.getByRole('slider', { name: 'Playhead' });
    const box = await scrub.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height / 2, { steps: 8 });
    await page.waitForTimeout(250);
    const waveDuring = await page.locator('.wave__playhead').evaluate((element) => getComputedStyle(element).left);
    const during = Number(await scrub.getAttribute('aria-valuenow'));
    expect(during).toBeGreaterThan(20_000);
    expect(waveDuring).not.toBe('0px');

    await page.mouse.up();
    await page.waitForTimeout(100);
    const after = Number(await scrub.getAttribute('aria-valuenow'));
    expect(Math.abs(after - during)).toBeLessThan(800);
  });

  test('dragging the waveform moves both playheads', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const wave = await page.locator('.wave').boundingBox();
    expect(wave).not.toBeNull();
    if (!wave) return;
    await page.mouse.move(wave.x + wave.width * 0.1, wave.y + wave.height / 2);
    await page.mouse.down();
    await page.mouse.move(wave.x + wave.width * 0.7, wave.y + wave.height / 2, { steps: 10 });
    await page.waitForTimeout(150);
    const during = Number(await page.getByRole('slider', { name: 'Playhead' }).getAttribute('aria-valuenow'));
    const playhead = await page.locator('.wave__playhead').evaluate((element) => getComputedStyle(element).left);
    expect(during).toBeGreaterThan(20_000);
    expect(playhead).not.toBe('0px');

    await page.mouse.up();
    await page.waitForTimeout(100);
    await expect(page.getByRole('button', { name: /^Play$/ })).toBeVisible();
  });

  test('keeps a seek drag alive past the edges of the bar', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const scrub = page.getByRole('slider', { name: 'Playhead' });
    const box = await scrub.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 80, box.y + 140, { steps: 5 });
    await expect(scrub).toHaveAttribute('aria-valuenow', '0');
    const cursor = await page.evaluate(() => getComputedStyle(document.body).cursor);
    expect(cursor).toBe('ew-resize');

    await page.mouse.move(box.x + box.width + 120, box.y + 140, { steps: 6 });
    const farRight = Number(await scrub.getAttribute('aria-valuenow'));
    expect(farRight).toBeGreaterThan(35_000);

    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).cursor))
      .not.toBe('ew-resize');
  });

  test('offers installed and downloadable Google fonts in the style picker', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');
    await page.locator('.grid__row', { hasText: 'PLATFORM 3' }).click();
    await page.getByRole('button', { name: 'Style', exact: true }).click();

    const picker = page.locator('#style-font');
    await picker.scrollIntoViewIfNeeded();
    await picker.fill('Roboto');
    await expect(page.locator('.font-picker__option', { hasText: 'Roboto' }).first()).toBeVisible();
    await expect(page.locator('.font-picker__menu')).toContainText('Google Fonts');
    await expect(page.locator('.font-picker__footer')).toContainText('downloadable Google families');
    await page.keyboard.press('Escape');
  });

  test('imports a dropped ASS file through the launcher', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.dropzone')).toBeVisible();
    const transfer = await page.evaluateHandle(() => {
      const ass = [
        '[Script Info]',
        'ScriptType: v4.00+',
        'PlayResX: 1920',
        'PlayResY: 1080',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,30,1',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Dropped line',
        '',
      ].join('\n');
      const data = new DataTransfer();
      data.items.add(new File([ass], 'dropped.ass', { type: 'text/plain' }));
      return data;
    });
    await page.locator('.dropzone').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('.workspace')).toBeVisible();
    await expect(page.locator('.grid__row')).toHaveCount(1);
    await expect(page.locator('.grid__row')).toContainText('Dropped line');
    await expect(page.getByText('Suggested starting points')).toBeVisible();
    await expect(page.getByText('Demo project', { exact: true })).toHaveCount(0);
  });

  test('imports subtitles from the editor toolbar', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /open the demo project/i }).click();
    await page.waitForSelector('.workspace');

    const ass = [
      '[Script Info]',
      'ScriptType: v4.00+',
      'PlayResX: 1920',
      'PlayResY: 1080',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,30,1',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,Editor import',
      '',
    ].join('\n');
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import subtitles' }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'editor-import.ass',
      mimeType: 'text/plain',
      buffer: Buffer.from(ass),
    });

    await expect(page.locator('.editor-toolbar__count')).toContainText('1 line');
    await expect(page.locator('.grid__row')).toHaveCount(1);
    await expect(page.locator('.grid__row')).toContainText('Editor import');
  });

  test('repairs malformed ASS override blocks when importing', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.dropzone')).toBeVisible();
    const transfer = await page.evaluateHandle(() => {
      const ass = [
        '[Script Info]',
        'ScriptType: v4.00+',
        'PlayResX: 1920',
        'PlayResY: 1080',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Sign_Title,Source Han Serif SC,68,&H0042A9EB,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,1,8,0,0,0,1',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        'Dialogue: 0,0:00:00.50,0:00:01.48,Sign_Title,,0,0,0,,{an8}{pos(205,175)}{fad(300,250)}{blur0.6}{fsp2}清{N}风{N}洞{N}—{N}惠{N}安{N}殿',
        '',
      ].join('\n');
      const data = new DataTransfer();
      data.items.add(new File([ass], 'malformed-sign.ass', { type: 'text/plain' }));
      return data;
    });
    await page.locator('.dropzone').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('.workspace')).toBeVisible();
    await expect(page.locator('.grid__row')).toHaveCount(1);
    await page.locator('.grid__row').click();
    const editor = page.getByRole('textbox', { name: /Text \/ override tags/ });
    await expect(editor).toHaveValue(
      '{\\an8}{\\pos(205,175)}{\\fad(300,250)}{\\blur0.6}{\\fsp2}清\\N风\\N洞\\N—\\N惠\\N安\\N殿',
    );
  });

  test('renders subtitles over a paused video after seeking', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.dropzone')).toBeVisible();
    const transfer = await page.evaluateHandle((base64) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const data = new DataTransfer();
      data.items.add(new File([bytes], 'tiny-test.webm', { type: 'video/webm' }));
      return data;
    }, TINY_WEBM_BASE64);
    await page.locator('.dropzone').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('.workspace')).toBeVisible();
    await expect(page.getByRole('button', { name: /Snap to speech/i })).toBeEnabled();
    await page.getByRole('button', { name: /^add line$/i }).click();
    const editor = page.getByPlaceholder(/Dialogue, or/).first();
    await editor.fill('{\\an8\\pos(160,15)\\fs40}HELLO');
    await expect(page.locator('.stage__topright')).toContainText('LIBASS');
    await page.waitForTimeout(700);

    const canvas = page.locator('canvas.JASSUB');
    await expect(canvas).toHaveCount(1);
    await expect
      .poll(async () => Number(await canvas.getAttribute('width')), { timeout: 15000 })
      .toBeGreaterThan(300);
    const scrub = page.getByRole('slider', { name: 'Playhead' });
    const box = await scrub.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.waitForTimeout(600);

    const video = page.locator('.stage video');
    await video.evaluate((el) => {
      el.style.visibility = 'hidden';
    });
    await page.waitForTimeout(250);
    const screenshot = await page.locator('.stage').screenshot();
    await video.evaluate((el) => {
      el.style.visibility = '';
    });
    const bright = countBrightPixels(decodePng(screenshot), {
      x0: 0.32,
      y0: 0.12,
      x1: 0.68,
      y1: 0.45,
      threshold: 220,
    });
    expect(bright).toBeGreaterThan(250);
  });

  test('renders CJK subtitles with the bundled fallback font', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (message) => messages.push(message.text()));
    await page.goto('/');
    await expect(page.locator('.dropzone')).toBeVisible();
    const transfer = await page.evaluateHandle((base64) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const data = new DataTransfer();
      data.items.add(new File([bytes], 'tiny-test.webm', { type: 'video/webm' }));
      return data;
    }, TINY_WEBM_BASE64);
    await page.locator('.dropzone').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('.workspace')).toBeVisible();
    await page.getByRole('button', { name: /^add line$/i }).click();
    const editor = page.getByPlaceholder(/Dialogue, or/).first();
    await editor.fill('{\\an8\\pos(160,15)\\fs36}清风洞');
    await expect(page.locator('.stage__topright')).toContainText('LIBASS');
    await expect
      .poll(
        () =>
          messages.some(
            (message) =>
              message.includes('Using default font family') && message.includes('NotoSansSC'),
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    expect(messages.some((message) => message.includes('failed to find any fallback'))).toBe(false);

    const scrub = page.getByRole('slider', { name: 'Playhead' });
    const box = await scrub.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.waitForTimeout(500);

    const video = page.locator('.stage video');
    await video.evaluate((el) => {
      el.style.visibility = 'hidden';
    });
    await page.waitForTimeout(250);
    const screenshot = await page.locator('.stage').screenshot();
    await video.evaluate((el) => {
      el.style.visibility = '';
    });
    const bright = countBrightPixels(decodePng(screenshot), {
      x0: 0.28,
      y0: 0.06,
      x1: 0.72,
      y1: 0.45,
      threshold: 220,
    });
    expect(bright).toBeGreaterThan(150);
  });
});

// A 320x180 black VP8 WebM (0.8 s, 998 bytes) generated once with ffmpeg. It is
// inlined so the browser smoke test can cover real <video> playback without
// committing a media file or requiring ffmpeg on CI.
const TINY_WEBM_BASE64 =
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAO2EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE1TbuMU6uEHFO7a1OsggOg7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiECJAAAAAAAAFlSua9iuAQAAAAAAAE/XgQFzxYggFNh2eDPN35yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAP5QKrgkbCCAUC6gbSagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/xzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYzLjE2LjEwMHNz1mPAi2PFiCAU2HZ4M83fZ8ihRaOHRU5DT0RFUkSHlExhdmM2My4yNC4xMDAgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC44MDAwMDAwMDAAH0O2dUHk54EAo0CKgQAAgPAOAJ0BKkABtAAARwiFhYiFhIgCAgAGFgT3BoFkn2vbmyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eycuAP7/q1CAo52BAEMAsQIABhDYABgAGFgv9AAIgAQzX61yT5WAAKOdgQCFALECAAYQEAAYABhYL/QACIAEM1+tck+VgACjnYEAyACxAgAGEBAAGAAYWC/0AAiABDNfrXJPlYAAo52BAQsAsQIABhAQABgAGFgv9AAIgAQzX61yT5WAAKOdgQFNALECAAYQEAAYABhYL/QACIAEM1+tck+VgACjnYEBkACxAgAGEBAAGAAYWC/0AAiABDNfrXJPlYAAo5yBAdMAkQIABhAQFGAAYWC/0AAiABDNfrXJPlYAo52BAhUAsQIABhAQABgAGFgv9AAIgAQzX61yT5WAAKOdgQJYALECAAYQEAAYABhYL/QACIAEM1+tck+VgACjnYECmwCxAgAGEBAAGAAYWC/0AAiABDNfrXJPlYAAo52BAt0AsQIABhAQABgAGFgv9AAIgAQzX61yT5WAABxTu2uRu4+zgQC3iveBAfGCAbbwgQM=';
