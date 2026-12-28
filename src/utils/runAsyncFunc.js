/**
 * 把 Vela 的 success / fail 回调式接口包装成 Promise
 */
export default function runAsyncFunc(func, params) {
  return new Promise((resolve, reject) => {
    try {
      func(Object.assign({
        success: resolve,
        fail: (data, code) => {
          const err = new Error('code=' + code)
          err.code = code
          err.data = data
          reject(err)
        }
      }, params || {}))
    } catch (e) {
      reject(e)
    }
  })
}
