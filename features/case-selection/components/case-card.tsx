"use client";

import Link from "next/link";
import Image from "next/image";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronRight, Mic } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Case } from "@/features/case-selection/models/case";
import { studentCaseHref } from "@/features/case-selection/caseViewHref";

type CaseCardProps = {
  caseItem: Case;
  href?: string;
  titleClassName?: string;
  className?: string;
};

export function CaseCard({ caseItem, href, titleClassName, className }: CaseCardProps) {
  const caseHref = href ?? studentCaseHref(caseItem.id);
  const imageSrc =
    /^https?:\/\//.test(String(caseItem.imageUrl ?? ""))
      ? String(caseItem.imageUrl)
      : "/placeholder.svg";

  return (
    <Card
      className={cn("group h-full pt-0 overflow-hidden transition-all duration-300 hover:shadow-lg flex flex-col justify-between", className)}
      tabIndex={0}
    >
      <div>
        <div className="relative h-48 w-full overflow-hidden bg-gray-100">
          <Image
            src={imageSrc}
            alt={caseItem.title}
            fill
            className="object-cover transition-[transform,filter] duration-700 ease-out group-hover:scale-110 group-hover:brightness-105"
            sizes="500px"
            priority={false}
          />
          {/* Gradient overlay on hover */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
          <div className="absolute bottom-0 left-0 right-0 translate-y-2 opacity-0 transition-all duration-500 group-hover:translate-y-0 group-hover:opacity-100 p-3">
            <p className="text-white text-xs line-clamp-2 font-medium drop-shadow-md">
              {caseItem.description}
            </p>
          </div>
          {caseItem.difficulty && (
            <div className="absolute right-3 top-3 z-10">
              <Badge
                variant={
                  caseItem.difficulty === "Easy"
                    ? "success"
                    : caseItem.difficulty === "Medium"
                    ? "warning"
                    : "destructive"
                }
              >
                {caseItem.difficulty}
              </Badge>
            </div>
          )}
        </div>
        <CardHeader>
          <CardTitle className={titleClassName}>{caseItem.title}</CardTitle>
          <CardDescription>
            {caseItem.species} - {caseItem.category}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex-1">
          <p className="line-clamp-2 text-sm text-muted-foreground">
            {caseItem.description}
          </p>
        </CardContent>
      </div>
      <CardFooter className="flex flex-col gap-2 pt-0 pb-4 mt-auto">
        <Link href={`/live/${caseItem.id}`} className="w-full">
          <Button className="w-full flex items-center justify-center gap-1.5 shadow-sm">
            <Mic className="h-4 w-4" />
            Start Live Voice
            <ChevronRight className="ml-1 h-4 w-4" />
          </Button>
        </Link>
        <Link href={caseHref} className="w-full">
          <Button variant="ghost" size="sm" className="w-full text-xs text-muted-foreground hover:text-foreground">
            View Case & Instructions
          </Button>
        </Link>
      </CardFooter>
    </Card>
  );
}
