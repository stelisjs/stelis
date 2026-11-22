import { IdCard, Palette } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Appearance } from "./Appearance.tsx";
import { Button } from "./components/ui/button.tsx";
import { ButtonGroup } from "./components/ui/button-group.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "./components/ui/sidebar.tsx";
import { Employees } from "./Employees.tsx";
import {
  hashOf,
  SECTION_NAMES,
  SECTIONS,
  VIEW_NAMES,
  type Section,
} from "./ui.ts";

const SECTION_ICONS: Record<Section, LucideIcon> = {
  employees: IdCard,
  appearance: Palette,
};

const linkTo = (section: Section) => hashOf({ view: "settings", section });

export function SettingsSidebar({ section }: { section: Section }) {
  return (
    <Sidebar
      collapsible="none"
      className="sticky top-0 hidden h-svh w-56 border-r md:flex"
    >
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{VIEW_NAMES.settings}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {SECTIONS.map((candidate) => {
                const Icon = SECTION_ICONS[candidate];
                return (
                  <SidebarMenuItem key={candidate}>
                    <SidebarMenuButton
                      isActive={candidate === section}
                      render={<a href={linkTo(candidate)} />}
                    >
                      <Icon />
                      <span>{SECTION_NAMES[candidate]}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}

export function Settings({ section }: { section: Section }) {
  return (
    <>
      <ButtonGroup className="md:hidden">
        {SECTIONS.map((candidate) => (
          <Button
            key={candidate}
            size="sm"
            variant={candidate === section ? "default" : "outline"}
            render={<a href={linkTo(candidate)} />}
          >
            {SECTION_NAMES[candidate]}
          </Button>
        ))}
      </ButtonGroup>
      {section === "employees" && <Employees />}
      {section === "appearance" && <Appearance />}
    </>
  );
}
