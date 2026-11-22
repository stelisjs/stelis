import { Checkbox } from "./components/ui/checkbox.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import { CREW, SKILLS } from "./productionMock.ts";
import { useCommands, useStore } from "./store.ts";

export function Employees() {
  const vjestine = useStore((state) => state.zaposlenici.vjestine);
  const { DodijeliVjestinu, OduzmiVjestinu } = useCommands();
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Tko što radi</CardTitle>
        <CardDescription>
          Plan daje posao samo osobi koja ga zna raditi. Posao koji nitko ne zna
          ostaje bez termina, a narudžba stane na njemu.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Osoba</TableHead>
              {SKILLS.map((skill) => (
                <TableHead key={skill.skillId}>{skill.name}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {CREW.map((person) => (
              <TableRow key={person.name}>
                <TableCell className="pl-4 font-medium">
                  {person.name}
                </TableCell>
                {SKILLS.map((skill) => {
                  const payload = {
                    zaposlenik: person.name,
                    vjestina: skill.vjestina,
                  };
                  return (
                    <TableCell key={skill.skillId}>
                      <Checkbox
                        aria-label={`${person.name}: ${skill.name}`}
                        checked={(vjestine[person.name] ?? []).includes(
                          skill.vjestina,
                        )}
                        onCheckedChange={(checked) =>
                          checked
                            ? DodijeliVjestinu(payload)
                            : OduzmiVjestinu(payload)
                        }
                      />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
