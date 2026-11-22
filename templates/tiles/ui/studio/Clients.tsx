import { Users } from "lucide-react";
import { stageOf } from "../../domain/stage.ts";
import type { Klijent } from "../../projections/clients.ts";
import { day } from "../../utils/format.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./components/ui/empty.tsx";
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
  const customers = useStore((state) => state.clients.klijenti);
  const list = Object.values(customers).reverse();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
      <ItemGroup className="gap-1">
        {list.map((customer) => (
          <Item
            key={customer.klijentId}
            size="sm"
            className="aria-[current=true]:bg-muted"
            render={
              <a
                href={`#/clients/${customer.klijentId}`}
                aria-current={customer.klijentId === customerId}
              />
            }
          >
            <ItemContent>
              <ItemTitle>{customer.ime}</ItemTitle>
              <ItemDescription>{customer.email}</ItemDescription>
            </ItemContent>
          </Item>
        ))}
        {list.length === 0 && (
          <p className="text-muted-foreground">Još nema klijenata.</p>
        )}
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

function ClientDetail({ customer }: { customer: Klijent }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const { DodajBiljesku, PosaljiUzorak } = useCommands();
  const { klijentId: customerId } = customer;
  const notes = clients.biljeske
    .filter((note) => note.klijentId === customerId)
    .reverse();
  const samples = Object.values(clients.uzorci).filter(
    (s) => s.klijentId === customerId,
  );
  const enquiries = Object.values(sales.upiti).filter(
    (e) => e.klijentId === customerId,
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{customer.ime}</CardTitle>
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
              DodajBiljesku({
                klijentId: customerId,
                tekst: new FormData(form).get("text") as string,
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
                <li key={note.biljeskaId} className="py-2">
                  <time className="block text-xs text-muted-foreground">
                    {moment(note.timestamp)}
                  </time>
                  {note.tekst}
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
              <Item key={sample.uzorakId} size="sm" variant="outline">
                <ItemContent>
                  <ItemTitle>
                    {catalogue.plocice[sample.plocicaId]?.naziv}
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  {sample.poslan ? (
                    <span className="text-muted-foreground">
                      poslano {day(sample.poslan)}
                    </span>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        PosaljiUzorak({ uzorakId: sample.uzorakId })
                      }
                    >
                      Označi kao poslano
                    </Button>
                  )}
                </ItemActions>
              </Item>
            ))}
            {samples.length === 0 && (
              <p className="text-muted-foreground">Nema uzoraka.</p>
            )}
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
                key={enquiry.upitId}
                size="sm"
                variant="outline"
                render={<a href={`#/enquiries/${enquiry.upitId}`} />}
              >
                <ItemContent>
                  <ItemTitle>
                    {catalogue.plocice[enquiry.plocicaId]?.naziv},{" "}
                    {enquiry.povrsinaM2} m²
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  <StageBadge stage={stageOf(sales, production, enquiry)} />
                </ItemActions>
              </Item>
            ))}
            {enquiries.length === 0 && (
              <p className="text-muted-foreground">Nema upita.</p>
            )}
          </ItemGroup>
        </CardContent>
      </Card>
    </div>
  );
}
