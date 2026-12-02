'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { prepareUsbParent, planWindowsNcm } = require('../src/wired/prepare.cjs');

const parent = 'USB\\VID_05AC&PID_1901\\SIMULATED';
const ordinary = { activeValue: 3, activeUsbMuxInterface: 0, configurations: [{ mediaEndpoints: false }] };

test('prepare the Windows NCM selection before switching a recognized cold iPhone layout',()=>{
  const configurations=[
    {value:1,configurationIndex:0},
    {value:2,configurationIndex:1},
    {value:3,configurationIndex:2,usbMuxInterface:0},
    {value:4,configurationIndex:3,usbMuxInterface:2,appleEthernet:true}
  ];
  const report={activeValue:4,activeUsbMuxInterface:2,configurations};
  assert.deepEqual(planWindowsNcm(report),{
    ordinaryIndex:2,ordinaryValue:3,ordinaryMux:0,preferredIndex:4,preferredValue:5,
    earlySetup:true,activeValue:4,activeMux:2
  });
  assert.throws(()=>planWindowsNcm({...report,configurations:configurations.slice(0,3)}),{code:'USB_NCM_NOT_READY'});
  assert.equal(planWindowsNcm({...report,selected:{configurationIndex:4,value:5}}).earlySetup,false);
  assert.throws(()=>planWindowsNcm({...report,selected:{configurationIndex:5,value:6,appleEthernet:true}}),{code:'USB_NCM_NOT_READY'});
});

test('USB preparation reads by default and puts only the selected parent and actual mux in the native request', () => {
  const calls = [];
  function inspect(selected) { assert.equal(selected, parent); return ordinary; }
  function invoke(...args) { calls.push(args); return { action: 'fixture' }; }
  prepareUsbParent(parent, undefined, inspect, invoke);
  prepareUsbParent(parent, true, inspect, invoke);
  assert.deepEqual(calls, [[parent, 0, 1, false], [parent, 0, 1, true]]);
});

test('do not repeat a mode switch once a media configuration is exposed, even if it is not active', () => {
  const prepared = {...ordinary, configurations: [...ordinary.configurations, { mediaEndpoints: true }]};
  const result = prepareUsbParent(parent, true, () => prepared, () => assert.fail('mode switch attempted'));
  assert.equal(result.action, 'media-configuration-already-exposed');
  assert.equal(result.activeValue, ordinary.activeValue);
});

test('USB preparation rejects wildcard targets, other vendors and ambiguous active USBMUX', () => {
  for (const invalid of ['', 'USB\\VID_05AC&PID_1901\\*', 'USB\\VID_ABCD&PID_1901\\SIMULATED']) {
    assert.throws(() => prepareUsbParent(invalid, true, () => assert.fail('unexpected enumeration')), /complete Apple/);
  }
  assert.throws(() => prepareUsbParent(parent, true, () => ({...ordinary, activeUsbMuxInterface: undefined}),
    () => assert.fail('unexpected transfer')), /no unique USBMUX/);
});
