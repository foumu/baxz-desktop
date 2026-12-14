/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/renderer/**/*.html',
    './src/renderer/**/*.js'
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Microsoft YaHei"', '"Inter"', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#ECFEFF',
          100: '#CFFAFE',
          200: '#A5F3FC',
          500: '#06B6D4',
          600: '#0891B2',
          700: '#0E7490',
        },
        tealaccent: '#0D9488',
      },
      boxShadow: {
        topbar: '0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 2px rgba(15, 23, 42, 0.03)',
        glass: '0 8px 30px rgba(15, 23, 42, 0.10), 0 1px 3px rgba(15, 23, 42, 0.05)',
        'glass-lg': '0 20px 50px rgba(15, 23, 42, 0.16), 0 4px 14px rgba(15, 23, 42, 0.06)',
        marker: '0 4px 12px rgba(15, 23, 42, 0.22), 0 1px 3px rgba(15, 23, 42, 0.12)',
      }
    }
  },
  plugins: []
};
