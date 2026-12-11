import { describe, it, expect } from 'vitest';
import { writableCollection } from './crud.server';
describe('specialized collection write boundaries', () => {
  it.each(['support_tickets', 'faqs', 'templates'])('%s cannot bypass its audited API', name => {
    expect(() => writableCollection(name)).toThrow('Use validated Support and Content APIs');
  });
});
