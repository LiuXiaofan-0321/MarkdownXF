import '@fontsource-variable/inter/index.css'
import './styles/base.css'
import './styles/prose.css'
import './styles/editor.css'
import { mount } from 'svelte'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
