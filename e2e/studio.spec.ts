import { expect, test } from '@playwright/test';

test.describe('launcher and demo workspace', () => {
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
});
