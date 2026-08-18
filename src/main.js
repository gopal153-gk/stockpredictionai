import './style.css'
import { mountDashboard } from './dashboard.js'
import { createHero } from './components/hero.js'
import { createFeatures } from './components/features.js'
import { createModels } from './components/models.js'
import { createResults } from './components/results.js'
import { createFooter } from './components/footer.js'

const app = document.querySelector('#app')

// ---------------------------------------------------------------- app shell

const header = document.createElement('header')
header.className = 'app-header'
header.innerHTML = `
  <div class="app-header-inner">
    <a href="#/" class="logo">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="#0066ff"/>
        <path d="M6 22l6-8 5 4 9-11" stroke="#00d4aa" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      TradingAI Pro
    </a>
    <nav>
      <ul class="app-nav">
        <li><a href="#/" data-route="/">Realtime Dashboard</a></li>
        <li><a href="#/about" data-route="/about">About / Models</a></li>
      </ul>
    </nav>
    <a href="#/" class="cta-button app-cta">Launch Terminal</a>
  </div>
`
app.append(header)

const view = document.createElement('main')
view.id = 'view'
app.append(view)

// --------------------------------------------------------------- dashboard

let dashController = null

function renderDashboard() {
  view.innerHTML = ''
  dashController = mountDashboard(view)
}

// ------------------------------------------------------------------- about

function renderAbout() {
  view.innerHTML = `
    ${createHero()}
    ${createFeatures()}
    ${createModels()}
    ${createResults()}
    ${createFooter()}
  `
  // Smooth scrolling for navigation links
  view.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', function (e) {
      const href = this.getAttribute('href')
      if (href === '#/' || href.startsWith('#/')) return
      const target = view.querySelector(href)
      if (target) {
        e.preventDefault()
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    })
  })
  // Animate elements on scroll
  if (typeof IntersectionObserver !== 'undefined') {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) entry.target.classList.add('animate-in')
        })
      },
      { threshold: 0.1, rootMargin: '0px 0px -50px 0px' }
    )
    view.querySelectorAll('.animate-on-scroll').forEach((el) => observer.observe(el))
  }
}

// ------------------------------------------------------------------ router

function route() {
  const hash = window.location.hash || '#/'
  const path = hash.replace(/^#/, '') || '/'
  if (dashController) {
    dashController.destroy()
    dashController = null
  }
  document.body.classList.toggle('body-dashboard', path === '/')
  document.body.classList.toggle('body-about', path === '/about')
  for (const a of header.querySelectorAll('.app-nav a')) {
    a.classList.toggle('active', a.dataset.route === path)
  }
  if (path === '/' || path === '/dashboard') renderDashboard()
  else renderAbout()
}

window.addEventListener('hashchange', route)
route()

// Header scroll effect
window.addEventListener('scroll', () => {
  if (window.scrollY > 100) header.classList.add('scrolled')
  else header.classList.remove('scrolled')
})
