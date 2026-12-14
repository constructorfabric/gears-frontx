// Cases from CLDR 48 common/testData/personNameTest.
// Copyright © 1991–2025 Unicode, Inc. Unicode-3.0 (see UNICODE-LICENSE.txt).

import type { PersonName, PersonNameFormatOptions } from '../name-types.js';

type NameCases = {
  locale: string;
  name: PersonName;
  cases: readonly (readonly [PersonNameFormatOptions, string])[];
};

export const personNameCases: readonly NameCases[] = [
  {
    locale: 'ar',
    name: { given: 'منير', nameLocale: 'ar-AQ' },
    cases: [
      [{ order: 'givenFirst', length: 'long', usage: 'referring', formality: 'informal' }, 'منير'],
      [{ order: 'givenFirst', length: 'long', usage: 'monogram', formality: 'formal' }, 'م'],
      [{ order: 'givenFirst', length: 'long', usage: 'monogram', formality: 'informal' }, 'م'],
      [{ order: 'givenFirst', length: 'medium', usage: 'monogram', formality: 'formal' }, 'م'],
    ],
  },
  {
    locale: 'ar',
    name: { given: 'سميرة', surname: 'النجار', nameLocale: 'ar-AQ' },
    cases: [
      [{ order: 'givenFirst', length: 'long', usage: 'monogram', formality: 'formal' }, 'س.ا'],
    ],
  },
  {
    locale: 'ar',
    name: {
      title: 'السيد',
      given: 'أحمد رامي',
      informal: { given: 'وسام' },
      given2: 'نجيب محفوظ',
      surnamePrefix: 'أبو',
      surnameCore: 'الأغا',
      surname2: 'علم الدين',
      generation: 'الابن',
      credentials: 'النائب',
      nameLocale: 'ar-AQ',
    },
    cases: [
      [
        { order: 'givenFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'السيد أحمد رامي نجيب محفوظ أبو الأغا الابن، النائب',
      ],
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'أبو الأغا، أحمد رامي نجيب محفوظ',
      ],
    ],
  },
  {
    locale: 'ar',
    name: {
      title: 'الدكتور',
      given: 'عايدة كورنيليا',
      informal: { given: 'نيللي' },
      given2: 'سيزار مارتن',
      surnamePrefix: 'فون',
      surnameCore: 'برول',
      surname2: 'غونزاليس دومينغو',
      generation: 'الإبن',
      credentials: 'طبيب وجراح',
      nameLocale: 'ja-AQ',
    },
    cases: [
      [
        { order: 'givenFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'الدكتور عايدة كورنيليا سيزار مارتن فون برول الإبن، طبيب وجراح',
      ],
    ],
  },
  {
    locale: 'de',
    name: { given: 'Max', given2: 'Ben', surname: 'Mustermann', nameLocale: 'de-AQ' },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'Mustermann, Max Ben',
      ],
    ],
  },
  {
    locale: 'de',
    name: {
      title: 'Dr.',
      given: 'Paul',
      informal: { given: 'Pauli' },
      given2: 'Vinzent',
      surnamePrefix: 'von',
      surnameCore: 'Fischer',
      generation: 'jr.',
      credentials: 'MdB',
      nameLocale: 'de-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'von Fischer, Dr. Paul Vinzent jr. MdB',
      ],
    ],
  },
  {
    locale: 'de',
    name: {
      title: 'Prof. Dr.',
      given: 'Anna Cornelia',
      informal: { given: 'Nele' },
      given2: 'Eva Sophia',
      surnamePrefix: 'van den',
      surnameCore: 'Wolf',
      surname2: 'Becker Schmidt',
      generation: 'jr.',
      credentials: 'M.D. Ph.D.',
      nameLocale: 'ko-AQ',
    },
    cases: [
      [
        { order: 'givenFirst', length: 'short', usage: 'referring', formality: 'informal' },
        'Nele v. d. W.',
      ],
    ],
  },
  {
    locale: 'en',
    name: { given: 'Irene', surname: 'Adler', nameLocale: 'en-AQ' },
    cases: [
      [
        { order: 'givenFirst', length: 'short', usage: 'referring', formality: 'formal' },
        'I. Adler',
      ],
    ],
  },
  {
    locale: 'en',
    name: {
      title: 'Prof. Dr.',
      given: 'Ada Cornelia',
      informal: { given: 'Neele' },
      given2: 'César Martín',
      surnamePrefix: 'von',
      surnameCore: 'Brühl',
      surname2: 'González Domingo',
      generation: 'Jr',
      credentials: 'MD DDS',
      nameLocale: 'ja-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'von Brühl Prof. Dr. Ada Cornelia César Martín Jr, MD DDS',
      ],
      [
        { order: 'surnameFirst', length: 'medium', usage: 'referring', formality: 'formal' },
        'von Brühl Ada Cornelia C.M. Jr, MD DDS',
      ],
      [
        { order: 'surnameFirst', length: 'long', usage: 'addressing', formality: 'formal' },
        'Prof. Dr. von Brühl',
      ],
    ],
  },
  {
    locale: 'fr',
    name: { given: 'Adèle', nameLocale: 'fr-AQ' },
    cases: [
      [{ order: 'givenFirst', length: 'long', usage: 'monogram', formality: 'informal' }, 'A'],
    ],
  },
  {
    locale: 'fr',
    name: {
      title: 'M.',
      given: 'Jean-Nicolas',
      informal: { given: 'Nico' },
      given2: 'Louis Marcel',
      surnamePrefix: 'de',
      surnameCore: 'Bouchart',
      generation: 'fils',
      nameLocale: 'fr-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'short', usage: 'referring', formality: 'formal' },
        'de Bouchart J.-N. L. M.',
      ],
    ],
  },
  {
    locale: 'fr',
    name: {
      title: 'Prof. Dr.',
      given: 'María Florencia',
      informal: { given: 'Flor' },
      given2: 'Martina Cristina',
      surnamePrefix: 'von',
      surnameCore: 'Brühl',
      surname2: 'González Domingo',
      generation: 'Jr.',
      credentials: 'MD DDS',
      nameLocale: 'ko-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'Prof. Dr. von Brühl María Florencia Martina Cristina Jr., MD DDS',
      ],
    ],
  },
  {
    locale: 'hi',
    name: {
      title: 'श्री',
      given: 'ललित',
      informal: { given: 'लखन' },
      given2: 'कुमार',
      surnameCore: 'शर्मा',
      generation: 'द्वितीय',
      credentials: 'एम॰डी॰',
      nameLocale: 'hi-AQ',
    },
    cases: [
      [
        { order: 'givenFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'श्री ललित कुमार शर्मा एम॰डी॰',
      ],
    ],
  },
  {
    locale: 'hi',
    name: {
      title: 'प्रो॰ डॉ॰',
      given: 'माइकल',
      informal: { given: 'माइक' },
      given2: 'जॉन',
      surnamePrefix: 'वॉन',
      surnameCore: 'वॉटसन',
      surname2: 'चेस्टर',
      generation: 'जूनियर',
      credentials: 'एम॰डी॰, पी॰एच॰डी॰',
      nameLocale: 'ko-AQ',
    },
    cases: [
      [
        { order: 'givenFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'प्रो॰ डॉ॰ माइकल जॉन वॉन वॉटसन चेस्टर, एम॰डी॰, पी॰एच॰डी॰',
      ],
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'प्रो॰ डॉ॰ वॉन वॉटसन माइकल जॉन, एम॰डी॰, पी॰एच॰डी॰',
      ],
    ],
  },
  {
    locale: 'ja',
    name: {
      title: '博士',
      given: 'ジェニファー',
      informal: { given: 'ジェニー' },
      given2: 'ソフィア',
      surnamePrefix: 'フォン',
      surnameCore: 'スミス',
      generation: 'ジュニア',
      credentials: '医学博士',
      nameLocale: 'fr-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'フォン・スミス・ソフィア・ジェニファー博士',
      ],
      [
        { order: 'surnameFirst', length: 'long', usage: 'addressing', formality: 'formal' },
        'フォン・スミス・ジェニファー博士',
      ],
      [
        { order: 'surnameFirst', length: 'medium', usage: 'referring', formality: 'formal' },
        'フォン・スミス・ジェニファー博士',
      ],
    ],
  },
  {
    locale: 'ko',
    name: {
      title: '교수',
      given: '에이다 코넬리아',
      informal: { given: '닐' },
      given2: '세사르 마르틴',
      surnamePrefix: '폰',
      surnameCore: '볼프',
      surname2: '베커 슈미트',
      generation: '주니어',
      credentials: '박사',
      nameLocale: 'fr-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        '폰 볼프 에이다 코넬리아 세사르 마르틴 박사',
      ],
      [
        { order: 'surnameFirst', length: 'medium', usage: 'referring', formality: 'formal' },
        '폰 볼프 에이다 코넬리아 박사',
      ],
      [
        { order: 'surnameFirst', length: 'short', usage: 'referring', formality: 'formal' },
        '폰 볼프 에이다 코넬리아',
      ],
    ],
  },
  {
    locale: 'nl',
    name: {
      title: 'mevrouw',
      given: 'Ada Cornelia',
      informal: { given: 'Neele' },
      given2: 'César Martín',
      surnamePrefix: 'von',
      surnameCore: 'Brühl',
      surname2: 'González Domingo',
      generation: 'jr.',
      credentials: 'PhD',
      nameLocale: 'ja-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        'von Brühl mevrouw Ada Cornelia César Martín jr., PhD',
      ],
      [
        { order: 'surnameFirst', length: 'medium', usage: 'referring', formality: 'formal' },
        'von Brühl Ada Cornelia C.M. jr., PhD',
      ],
      [
        { order: 'surnameFirst', length: 'short', usage: 'referring', formality: 'formal' },
        'von Brühl A.C.C.M.',
      ],
    ],
  },
  {
    locale: 'zh',
    name: { given: '宇瀚', nameLocale: 'zh-AQ' },
    cases: [
      [{ order: 'givenFirst', length: 'short', usage: 'referring', formality: 'formal' }, '宇瀚'],
    ],
  },
  {
    locale: 'zh',
    name: {
      title: '教授',
      given: '艾达·科妮莉亚',
      informal: { given: '尼尔' },
      given2: '塞萨尔·马丁',
      surnamePrefix: '冯',
      surnameCore: '布鲁赫',
      generation: '小',
      credentials: '博士',
      nameLocale: 'en-AQ',
    },
    cases: [
      [
        { order: 'surnameFirst', length: 'long', usage: 'referring', formality: 'formal' },
        '小冯·布鲁赫·艾达·科妮莉亚·塞萨尔·马丁·博士教授',
      ],
      [
        { order: 'surnameFirst', length: 'medium', usage: 'referring', formality: 'formal' },
        '小冯·布鲁赫·艾达·科妮莉亚·塞·萨·马博士',
      ],
    ],
  },
];
