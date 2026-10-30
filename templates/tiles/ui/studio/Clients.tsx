import { Users } from "lucide-react";
import { stageOf } from "../../domain/stage.ts";
import type { Customer } from "../../projections/clients.ts";
import { day } from "../../utils/format.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "./components/ui/empty.tsx";
import { Field } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "./components/ui/item.tsx";
import { StageBadge } from "./Enquiries.tsx";
import { moment } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

export function Clients({ customerId }: { customerId?: string }) {
  const customers = useStore((state) => state.clients.customers);
  const list = Object.values(customers).reverse();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
      <ItemGroup className="gap-1">
        {list.map((customer) => (
          <Item
            key={customer.customerId}
            size="sm"
            className="aria-[current=true]:bg-muted"
            render={
              <a
                href={`#/clients/${customer.customerId}`}
                aria-current={customer.customerId === customerId}
              />
            }
          >
            <ItemContent>
              <ItemTitle>{customer.name}</ItemTitle>
              <ItemDescription>{customer.email}</ItemDescription>
            </ItemContent>
          </Item>
        ))}
        {list.length === 0 && <p className="text-muted-foreground">Još nema klijenata.</p>}
      </ItemGroup>
      {customerId && customers[customerId] ? (
        <ClientDetail customer={customers[customerId]} />
      ) : (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Users />
            </EmptyMedia>
            <EmptyTitle>Odaberite klijenta</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

function ClientDetail({ customer }: { customer: Customer }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const { AddNote, ShipSample } = useCommands();
  const { customerId } = customer;
  const notes = clients.notes.filter((note) => note.customerId === customerId).reverse();
  const samples = Object.values(clients.samples).filter((s) => s.customerId === customerId);
  const enquiries = Object.values(sales.enquiries).filter((e) => e.customerId === customerId);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{customer.name}</CardTitle>
          <CardDescription>
            <a href={`mailto:${customer.email}`} className="hover:underline">
              {customer.email}
            </a>
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bilješke</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              AddNote({
                customerId,
                text: new FormData(form).get("text") as string,
              });
              form.reset();
            }}
          >
            <Field orientation="horizontal">
              <Input
                name="text"
                aria-label="Bilješka"
                placeholder="Poziv, posjet, želje…"
                required
                pattern=".*\S.*"
              />
              <Button type="submit">Dodaj bilješku</Button>
            </Field>
          </form>
          {notes.length > 0 && (
            <ul className="flex flex-col divide-y">
              {notes.map((note) => (
                <li key={note.noteId} className="py-2">
                  <time className="block text-xs text-muted-foreground">{moment(note.at)}</time>
                  {note.text}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Uzorci</CardTitle>
        </CardHeader>
        <CardContent>
          <ItemGroup className="gap-1">
            {samples.map((sample) => (
              <Item key={sample.sampleId} size="sm" variant="outline">
                <ItemContent>
                  <ItemTitle>{catalogue.tiles[sample.tileId]?.name}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  {sample.shippedAt ? (
                    <span className="text-muted-foreground">poslano {day(sample.shippedAt)}</span>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => ShipSample({ sampleId: sample.sampleId })}
                    >
                      Označi kao poslano
                    </Button>
                  )}
                </ItemActions>
              </Item>
            ))}
            {samples.length === 0 && <p className="text-muted-foreground">Nema uzoraka.</p>}
          </ItemGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Upiti</CardTitle>
        </CardHeader>
        <CardContent>
          <ItemGroup className="gap-1">
            {enquiries.map((enquiry) => (
              <Item
                key={enquiry.enquiryId}
                size="sm"
                variant="outline"
                render={<a href={`#/enquiries/${enquiry.enquiryId}`} />}
              >
                <ItemContent>
                  <ItemTitle>
                    {catalogue.tiles[enquiry.tileId]?.name}, {enquiry.areaSqm} m²
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  <StageBadge stage={stageOf(sales, production, enquiry)} />
                </ItemActions>
              </Item>
            ))}
            {enquiries.length === 0 && <p className="text-muted-foreground">Nema upita.</p>}
          </ItemGroup>
        </CardContent>
      </Card>
    </div>
  );
}
