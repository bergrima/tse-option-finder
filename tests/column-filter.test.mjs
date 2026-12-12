import assert from 'node:assert/strict';
import { columnFilteringFeature, createFilteredRowModel, tableFeatures, useTable } from '@tanstack/react-table';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { moduleUrl } from './module-loader.mjs';

const { parseColumnFilter, matchesColumnFilter, filterColumnRow } = await import(moduleUrl('../lib/column-filter.ts'));
const numeric = (expression, actual) => matchesColumnFilter(actual, parseColumnFilter(expression, 'number'));

for (const [expression, equal, lower, higher] of [
  ['>10', false, false, true],
  ['>=10', true, false, true],
  ['<10', false, true, false],
  ['<=10', true, true, false],
  ['=10', true, false, false],
  ['<>10', false, true, true],
  ['10', true, false, false],
]) {
  assert.deepEqual([numeric(expression, 10), numeric(expression, 9), numeric(expression, 11)], [equal, lower, higher]);
}

assert.equal(numeric('≤ −۱٬۲۳۴٫۵٪', -1234.5), true);
assert.equal(numeric('>=١٬٠٠٠', 1000), true);
assert.equal(numeric('!=0', 0), false);
assert.equal(numeric('<>0', null), false);
assert.equal(numeric('>0', Infinity), false);
assert.equal(numeric('>5%', 6), true);
assert.deepEqual([10, 11, 19, 20].map((value) => numeric('>10 & <20', value)), [false, true, true, false]);
assert.deepEqual([10, 20, 21].map((value) => numeric('≤۲۰&≥۱۰', value)), [true, true, false]);
assert.deepEqual([9, 10, 20, 21].map((value) => numeric('<10 | >20', value)), [true, false, false, true]);
assert.deepEqual([0, 10, 15, 20, 21].map((value) => numeric('=0 | >10 & <20', value)), [true, false, true, false, false]);
assert.equal(numeric('>=10 & <=10', 10), true);
assert.equal(numeric('>20 & <10', 15), false);
assert.equal(matchesColumnFilter('1405/09/15', parseColumnFilter('>=1405/09/01 & <=1405/09/30', 'date')), true);
for (const invalid of ['', '>', '=<>5', '1,2', '<=متن', '>10 <20', '>10 و <20', '>10&', '|<20', '>10&&<20', '10||20']) {
  assert.equal(parseColumnFilter(invalid, 'number'), null);
}

assert.equal(matchesColumnFilter('كال اهرم', parseColumnFilter('کال', 'text')), true);
assert.equal(matchesColumnFilter('کال اهرم', parseColumnFilter('=کال', 'text')), false);
assert.equal(matchesColumnFilter('خودرو', parseColumnFilter('=اهرم | =خودرو', 'text')), true);
assert.equal(matchesColumnFilter('۱۴۰۵/۹/۱۰', parseColumnFilter('>=1405-09-10', 'date')), true);
assert.equal(matchesColumnFilter('۱۴۰۵/۹/۹', parseColumnFilter('>=1405/09/10', 'date')), false);
assert.equal(parseColumnFilter('1405/13/1', 'date'), null);
assert.equal(filterColumnRow({ getValue: () => false }, 'activeTrading', parseColumnFilter('=فعال', 'text')), false);

function FilteredBids({ bidFilter }) {
  const columnFilters = [{ id: 'ticker', value: parseColumnFilter('=اهرم', 'text') }];
  if (bidFilter) columnFilters.push({ id: 'bid', value: parseColumnFilter(bidFilter, 'number') });
  const table = useTable({
    features: tableFeatures({ columnFilteringFeature, filteredRowModel: createFilteredRowModel() }),
    columns: [{ accessorKey: 'bid' }, { accessorKey: 'ticker' }],
    defaultColumn: { filterFn: filterColumnRow },
    data: [{ bid: 1000, ticker: 'اهرم' }, { bid: 1500, ticker: 'اهرم' }, { bid: 1200, ticker: 'خودرو' }],
    initialState: { columnFilters },
  });
  return table.getRowModel().rows.map(({ original }) => original.bid).join(',');
}

assert.equal(renderToStaticMarkup(createElement(FilteredBids, { bidFilter: '>1000' })), '1500');
assert.equal(renderToStaticMarkup(createElement(FilteredBids, { bidFilter: '>900 & <1500' })), '1000');
assert.equal(renderToStaticMarkup(createElement(FilteredBids, { bidFilter: '=1000 | =1500' })), '1000,1500');
assert.equal(renderToStaticMarkup(createElement(FilteredBids, { bidFilter: '<1000' })), '');
assert.equal(renderToStaticMarkup(createElement(FilteredBids)), '1000,1500');
