
'use client'
import { useApp } from '@/components/AppProvider'
import { Row, Section, Switch } from '@/components/ui'
import { usePatchMe } from '../settings/usePatchMe'

export default function InterfaceSettings() {
  const { user } = useApp()
  const patch = usePatchMe()

  const profile = user.settings.interfaceProfile ?? {
    enabled: !!user.settings.foodLogStyle,
    dashboard: 'v2' as const,
    weekly: 'strategy' as const
  }

  const toggle = async (enabled: boolean) => {
    await patch({
      settings: {
        foodLogStyle: enabled,
        interfaceProfile: { ...profile, enabled }
      }
    })
  }

  return (
    <div className="space-y-4">
      <Section
        title="Food Log Style"
        footer="This profile changes navigation only when enabled. Your original pages, layouts and saved Stats preferences remain available."
      >
        <div className="lrow">
          <span className="lrow-m">
            <span className="lrow-t">Enable Food Log Style</span>
            <span className="lrow-s">Use the configurable experience</span>
          </span>
          <Switch
            checked={profile.enabled}
            onChange={toggle}
            label="Enable Food Log Style"
          />
        </div>
      </Section>

      {profile.enabled && (
        <Section
          title="Choose page destinations"
          footer="These choices affect only the Food Log Style profile."
        >
          <div className="p-3 space-y-2">
            <div className="font-medium text-sm">Dashboard tab</div>
            <div className="text-sm font-medium px-3 py-2 rounded-lg bg-[var(--surface-2)]">
              Dashboard 2.0
            </div>
          </div>
        </Section>
      )}

      <Section title="Other tabs">
        <Row icon="pill" title="Supplements" subtitle="Original Supplements page" />
        <Row icon="utensils" title="Food" subtitle="Original Food page" />
      </Section>
    </div>
  )
}
