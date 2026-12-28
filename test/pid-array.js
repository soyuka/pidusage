const test = require('ava')
const mockery = require('mockery')
const fs = require('fs')
const os = require('os')

test.beforeEach(() => {
  mockery.enable({ warnOnReplace: false, warnOnUnregistered: false, useCleanCache: true })
})

test.afterEach.always(() => {
  mockery.deregisterAll()
  mockery.disable()
})

function load () {
  let updateCpu
  const opened = []
  const values = Array(22).fill('0')
  values[21] = '2'
  const stat = '12 (test) ' + values.join(' ')

  mockery.registerMock('os', { ...os, platform: () => 'linux' })
  mockery.registerMock('fs', {
    ...fs,
    existsSync: () => false,
    open: (path, mode, callback) => {
      opened.push(path)
      callback(null, 42)
    },
    read: (fd, buffer, offset, length, position, callback) => {
      buffer.write(stat)
      callback(null, stat.length, buffer)
    },
    close: (fd, callback) => callback(null)
  })
  mockery.registerMock('./helpers/cpu', (cpu, callback) => {
    updateCpu = callback
  })

  const pidusage = require('..')
  return {
    pidusage,
    opened,
    resume: () => updateCpu(null, { clockTick: 100, pageSize: 4096, uptime: 100 })
  }
}

test.serial('keeps the requested pids when the caller empties the array during CPU lookup', t => {
  const { pidusage, opened, resume } = load()
  const pids = [12, 34]
  let called = 0
  pidusage(pids, (err, stats) => {
    t.falsy(err)
    t.deepEqual(Object.keys(stats), ['12', '34'])
    called++
  })
  t.deepEqual(pids, [12, 34])
  pids.length = 0
  resume()
  t.is(called, 1)
  t.deepEqual(opened, ['/proc/12/stat', '/proc/34/stat'])
  pidusage.clear()
})

test.serial('keeps the requested pids when the caller replaces array entries', async t => {
  const { pidusage, opened, resume } = load()
  const pids = [12]
  const result = pidusage(pids)
  pids[0] = 34
  pids.push(56)
  resume()
  const stats = await result
  t.deepEqual(Object.keys(stats), ['12'])
  t.deepEqual(opened, ['/proc/12/stat'])
  t.deepEqual(pids, [34, 56])
  pidusage.clear()
})

test.serial('accepts a frozen pid array without changing its string values', async t => {
  const { pidusage, resume } = load()
  const pids = Object.freeze(['12'])
  const result = pidusage(pids)
  resume()
  t.deepEqual(Object.keys(await result), ['12'])
  t.deepEqual(pids, ['12'])
  pidusage.clear()
})
