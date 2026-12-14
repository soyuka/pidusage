const mockery = require('mockery')
const test = require('ava')
const os = require('os')

const IS_WIN = os.platform().match(/^win/)

test.before(() => {
  mockery.enable({
    warnOnReplace: false,
    warnOnUnregistered: false,
    useCleanCache: true
  })
})

test.beforeEach(() => {
  mockery.resetCache()
})

test.after(() => {
  mockery.disable()
})

test('procfile stat', async t => {
  if (IS_WIN) {
    t.pass()
    return
  }

  const fs = require('fs')
  let openCalled = 0

  fs.open = function (path, mode, cb) {
    openCalled++
    cb(null, 10)
  }

  fs.readFile = function (path, encoding, callback) {
    if (path === '/proc/uptime') {
      callback(null, '100 0')
    }
  }

  fs.read = function (fd, buffer, offset, length, position, callback) {
    // proc/<pid>/stat
    let infos = '0 (test)'
    for (let i = 0; i < 22; i++) {
      if (i === 12) {
        infos += ' ' + 10000 // currentStime 10000 * clockTick
      } else {
        infos += ' 0'
      }
    }

    buffer.write(infos)
    callback(null, infos.length, buffer)
  }

  fs.existsSync = function (path) {
    if (path === '/etc/alpine-release') { return true }
    return false
  }

  const os = require('os')
  os.platform = function () { return 'linux' }

  mockery.registerMock('os', os)
  mockery.registerMock('fs', fs)
  mockery.registerMock('./cpu.js', function (cpu, next) {
    next({
      clockTick: 100,
      uptime: 100,
      pagesize: 4096
    })
  })

  const m = require('..')
  let stat = await m(10)
  t.is(stat.cpu, 0)
  t.is(stat.memory, 0)
  t.is(stat.ppid, 0)
  t.is(stat.pid, 10)
  t.is(typeof stat.elapsed, 'number', 'elapsed')
  t.false(isNaN(stat.elapsed), 'elapsed')
  t.is(typeof stat.timestamp, 'number', 'timestamp')
  t.false(isNaN(stat.timestamp), 'timestamp')

  stat = await m(10)
  t.is(openCalled, 1)
})

function validStatLine (stimeTicks = 10000) {
  let infos = '0 (test)'
  for (let i = 0; i < 22; i++) {
    infos += i === 12 ? ' ' + stimeTicks : ' 0'
  }
  return infos
}

test.serial('procfile closes freshly opened fd when read fails', async t => {
  if (IS_WIN) {
    t.pass()
    return
  }

  const realFs = require('fs')
  const closedFds = []
  let openCalled = 0

  mockery.registerMock('os', { ...os, platform: () => 'linux' })
  mockery.registerMock('fs', {
    ...realFs,
    existsSync: () => false,
    open: function (filePath, mode, cb) {
      openCalled++
      cb(null, 42)
    },
    read: function (fd, buffer, offset, length, position, cb) {
      const err = new Error('ESRCH')
      err.code = 'ESRCH'
      cb(err)
    },
    close: function (fd, cb) {
      closedFds.push(fd)
      if (cb) cb(null)
    }
  })
  mockery.registerMock('./helpers/cpu', function (cpu, next) {
    next(null, { clockTick: 100, pageSize: 4096, uptime: 100 })
  })

  const m = require('..')
  try {
    await t.throwsAsync(() => m(10), { message: 'ESRCH' })
    t.is(openCalled, 1)
    t.deepEqual(closedFds, [42])
  } finally {
    m.clear()
    mockery.deregisterAll()
  }
})

test.serial('procfile keeps cached fd open when read fails and allows reuse', async t => {
  if (IS_WIN) {
    t.pass()
    return
  }

  const realFs = require('fs')
  const closedFds = []
  let openCalled = 0
  let shouldFailRead = false

  mockery.registerMock('os', { ...os, platform: () => 'linux' })
  mockery.registerMock('fs', {
    ...realFs,
    existsSync: () => false,
    open: function (filePath, mode, cb) {
      openCalled++
      cb(null, 42)
    },
    read: function (fd, buffer, offset, length, position, cb) {
      if (shouldFailRead) {
        const err = new Error('ESRCH')
        err.code = 'ESRCH'
        return cb(err)
      }
      const infos = validStatLine()
      buffer.write(infos)
      cb(null, infos.length, buffer)
    },
    close: function (fd, cb) {
      closedFds.push(fd)
      if (cb) cb(null)
    }
  })
  mockery.registerMock('./helpers/cpu', function (cpu, next) {
    next(null, { clockTick: 100, pageSize: 4096, uptime: 100 })
  })

  const m = require('..')
  try {
    const first = await m(10)
    t.is(first.pid, 10)
    t.is(openCalled, 1)
    t.deepEqual(closedFds, [])

    shouldFailRead = true
    await t.throwsAsync(() => m(10), { message: 'ESRCH' })
    t.deepEqual(closedFds, [])

    shouldFailRead = false
    const third = await m(10)
    t.is(third.pid, 10)
    t.is(openCalled, 1)
    t.deepEqual(closedFds, [])
  } finally {
    m.clear()
    mockery.deregisterAll()
  }
})
