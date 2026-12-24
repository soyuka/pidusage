const mockery = require('mockery')
const test = require('ava')
const os = require('os')
const mockdate = require('mockdate')
const { promisify } = require('util')

const mocks = require('./helpers/_mocks')

const timeout = ms => new Promise((resolve, reject) => setTimeout(resolve, ms))

test.before(() => {
  mockery.enable({
    warnOnReplace: false,
    warnOnUnregistered: false,
    useCleanCache: true
  })
  mockdate.set(new Date(1427749200000))
})

test.beforeEach(() => {
  mockery.resetCache()
})

test.after(() => {
  mockery.disable()
  mockdate.reset()
})

test.serial('should compute the cpu usage from fractions of a second', async t => {
  const getUptime = os.uptime
  let uptime = 100
  let userTime = 0
  os.uptime = () => uptime

  mockery.registerMock('child_process', {
    spawn: () => {
      // a process that keeps one core busy, sampled every 0.6 seconds
      uptime += 0.6
      userTime += 6000000
      const stdout = '' +
        'CreationDate               KernelModeTime  ParentProcessId  ProcessId  UserModeTime  WorkingSetSize' + os.EOL +
        '20150329221650.080654+060  0               0                778        ' + userTime + '    110821376'

      return mocks.spawn(stdout, '', null, 0, null)
    }
  })

  const wmic = require('../lib/wmic')

  try {
    for (let i = 0; i < 5; i++) {
      const result = await promisify(wmic)([778], { maxage: 1000 })
      t.is(Math.round(result[778].cpu), 100)
    }
  } finally {
    os.uptime = getUptime
    mockery.deregisterMock('child_process')
  }
})

test('should parse wmic output on Windows', async t => {
  const stdout = '' +
    'CreationDate               KernelModeTime  ParentProcessId  ProcessId  UserModeTime  WorkingSetSize' + os.EOL +
    '20150329221650.080654+060  153750000       0                777        8556250000    110821376'

  let calls = 0

  mockery.registerMock('child_process', {
    spawn: () => {
      calls++
      return mocks.spawn(stdout, '', null, 0, null)
    }
  })

  const wmic = require('../lib/wmic')

  let result = await promisify(wmic)([6456], { maxage: 1000 })
  t.deepEqual(result, {
    777: {
      cpu: 0,
      memory: 110821376,
      ppid: 0,
      pid: 777,
      ctime: (855625 + 15375),
      elapsed: 1427749200000 - new Date('2015-03-29T22:16:50.080654+0100').getTime(),
      timestamp: 1427749200000
    }
  })

  result = await promisify(wmic)([6456], { maxage: 1000 })

  t.is(calls, 3, '2 first calls to put in history + 1')

  mockdate.set(new Date(1427749202000))

  // wait 1 second, it should do 2 calls again
  await timeout(1000)

  calls = 0
  result = await promisify(wmic)([6456], { maxage: 1000 })

  t.is(calls, 2, '2 first calls')

  mockery.deregisterMock('child_process')
})
