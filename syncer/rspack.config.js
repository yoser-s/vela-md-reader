const path = require('node:path')
const { rspack } = require('@rspack/core')

const targets = ['last 2 versions', '> 0.2%', 'not dead', 'Firefox ESR']

/** @type {import('@rspack/core').Configuration} */
module.exports = {
  mode: 'production',
  devtool: false,
  entry: {
    main: './src/index.ts'
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'main.js',
    clean: true
  },
  resolve: {
    extensions: ['.ts', '.js']
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        use: [
          {
            loader: 'builtin:swc-loader',
            options: {
              jsc: {
                parser: { syntax: 'typescript' }
              },
              env: { targets }
            }
          }
        ]
      }
    ]
  },
  plugins: [
    new rspack.CopyRspackPlugin({
      patterns: [
        { from: 'manifest.json', to: '.' },
        { from: 'icon.png', to: '.' }
      ]
    })
  ]
}
