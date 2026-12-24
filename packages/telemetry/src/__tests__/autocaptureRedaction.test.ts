import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { createTelemetry } from '../index';
import type { TelemetryApiPayload } from '../utils/eventTypes';
import { getSessionKey } from '../utils/sessionUtils';
import { createMemoryStorage } from './helpers/memoryStorage';

const LIMIT = 1000;

describe('autocapture redaction and trimming', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.useFakeTimers();

    // A stored session keeps `start()` from emitting a session_start event.
    localStorage.setItem(
      getSessionKey(),
      JSON.stringify({ id: 'test-session', lastActivity: Date.now(), startTime: Date.now() }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  /** Renders the markup, clicks the element the selector finds, and returns the sent event data. */
  function captureClick(
    markup: string,
    selector: string,
    prepare?: () => void,
  ): Record<string, unknown> {
    const telemetry = createTelemetry({
      appName: 'test-app',
      appVersion: '1.0.0',
      navigationCapture: false,
    });
    telemetry.start();
    onTestFinished(() => telemetry.destroy());

    document.body.innerHTML = markup;
    prepare?.();
    const target = document.querySelector(selector)!;
    // A followed link would change the page's host for the tests after it.
    target.addEventListener('click', (e) => e.preventDefault());
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    vi.runAllTimers();

    const payload: TelemetryApiPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const record = payload.records.find((item) => item.value.name === 'autocapture_click');
    expect(record).toBeDefined();
    // The envelope stringifies each field of `data`.
    return Object.fromEntries(
      Object.entries(record!.value.data as Record<string, string>).map(([key, value]) => [
        key,
        JSON.parse(value),
      ]),
    );
  }

  describe('typed text', () => {
    test('should leave the text of a textarea out of its label text', () => {
      const data = captureClick('<label>Comment <textarea></textarea></label>', 'label', () => {
        document.querySelector('textarea')!.defaultValue = 'typed secret';
      });

      expect(data.$el_text).toBe('Comment ');
    });

    test.each([
      ['true', 'contenteditable="true"'],
      ['an upper-case true', 'contenteditable="TRUE"'],
      ['plaintext-only', 'contenteditable="plaintext-only"'],
      ['an empty value', 'contenteditable=""'],
      ['no value', 'contenteditable'],
    ])('should leave an editable region with %s out of the label text', (_case, attribute) => {
      const data = captureClick(
        `<label>Note <span ${attribute}>typed <b>secret</b></span></label>`,
        'label',
      );

      expect(data.$el_text).toBe('Note ');
    });

    test('should leave a region made editable without the attribute out of the label text', () => {
      const data = captureClick('<label>Note <span>typed secret</span></label>', 'label', () => {
        Object.defineProperty(document.querySelector('span')!, 'isContentEditable', {
          value: true,
        });
      });

      expect(data.$el_text).toBe('Note ');
    });

    test('should leave the options of a select out of its label text', () => {
      const data = captureClick(
        '<label>Country <select><option>Private choice</option></select></label>',
        'label',
      );

      expect(data.$el_text).toBe('Country ');
    });

    test('should record no text when the label holds nothing but an editable region', () => {
      const data = captureClick(
        '<label><span contenteditable="true">typed secret</span></label>',
        'label',
      );

      expect(data).not.toHaveProperty('$el_text');
    });

    test('should read only name, id and accessible label of a link inside an editable region', () => {
      const data = captureClick(
        `<div contenteditable="true"><p>
          <a href="https://secret.example/typed" title="typed title" class="typed-class"
            id="link-id" name="link-name" aria-label="link label">typed <b>link</b></a>
        </p></div>`,
        'b',
      );

      expect(data).toEqual({
        $el_tag_name: 'a',
        $el_attr_id: 'link-id',
        $el_attr_name: 'link-name',
        '$el_attr_aria-label': 'link label',
      });
    });

    test('should restrict a button in a non-editable island of an editable region', () => {
      const data = captureClick(
        `<div contenteditable="true">
          <span contenteditable="false"><button title="typed title">typed name</button></span>
        </div>`,
        'button',
      );

      expect(data).toEqual({ $el_tag_name: 'button' });
    });

    test('should keep the target of a link that wraps an editable region', () => {
      const data = captureClick(
        '<a href="/card">Card <span contenteditable="true">typed secret</span></a>',
        'span',
      );

      expect(data.$el_attr_href).toBe('/card');
      expect(data.$el_text).toBe('Card ');
    });

    test.each([
      ['textarea', '<textarea name="note" class="secret-class" title="x"></textarea>'],
      ['select', '<select name="note" class="secret-class" title="x"></select>'],
      ['input', '<input type="text" name="note" class="secret-class" title="x">'],
    ])('should not record the class of a %s', (tag, markup) => {
      expect(captureClick(markup, tag)).toEqual({ $el_tag_name: tag, $el_attr_name: 'note' });
    });
  });

  describe('ordinary elements', () => {
    test.each([
      ['label', '<label class="a b">Full <b>name</b> <input type="text"></label>', 'Full name '],
      ['button', '<button class="a b"><span>Save</span> all</button>', 'Save all'],
      ['a', '<a class="a b" href="/docs">Read <i>docs</i></a>', 'Read docs'],
      [
        'button',
        '<button class="a b" contenteditable="false">Not editable</button>',
        'Not editable',
      ],
    ])('should record the text and class of a %s', (tag, markup, text) => {
      const data = captureClick(markup, tag);

      expect(data.$el_text).toBe(text);
      expect(data.$el_attr_class).toBe('a b');
    });

    test('should trim long text', () => {
      const data = captureClick(`<button>${'t'.repeat(LIMIT + 500)}</button>`, 'button');

      expect(data.$el_text).toBe(`${'t'.repeat(LIMIT)}...`);
    });
  });

  describe('long attribute values', () => {
    test('should trim the target and the external target of a link', () => {
      const href = `https://other.example/${'p'.repeat(5000)}`;
      const data = captureClick(`<a href="${href}">Link</a>`, 'a');

      expect(data.$el_attr_href).toBe(`${href.slice(0, LIMIT)}...`);
      expect(data.$external_click_url).toBe(`${href.slice(0, LIMIT)}...`);
    });

    test('should trim the class list', () => {
      const data = captureClick(`<button class="${'c'.repeat(3000)}">Save</button>`, 'button');

      expect(data.$el_attr_class).toBe(`${'c'.repeat(LIMIT)}...`);
    });

    test('should record a short link target unchanged', () => {
      const data = captureClick('<a href="https://other.example/page">Link</a>', 'a');

      expect(data.$el_attr_href).toBe('https://other.example/page');
      expect(data.$external_click_url).toBe('https://other.example/page');
    });
  });
});
