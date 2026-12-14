'use client'

import NavBar from '@/app/components/NavBar'
import BadgesTab from './BadgesTab'
import Rankings from './Rankings'

export default function StatsPage() {
  return (
    <div>
      <NavBar />
      <div style={{ maxWidth: 800, margin: '40px auto', fontFamily: 'sans-serif', padding: '0 16px' }}>
        <Rankings />
        <BadgesTab />
      </div>
    </div>
  )
}
