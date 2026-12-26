"use client";

import { AddRecipesLinks } from "@/components/add-recipes-links";
import { CustomRecipeForm } from "@/components/custom-recipe-form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function AddRecipes({
  initialText,
  boards,
  canPublish,
}: {
  initialText: string;
  boards: { boardId: string; name: string }[];
  canPublish: boolean;
}) {
  // Both tabs stay mounted so switching keeps a chosen photo and live progress.
  return (
    <Tabs defaultValue="links">
      <TabsList>
        <TabsTrigger value="links">Paste links</TabsTrigger>
        <TabsTrigger value="manual">Enter manually</TabsTrigger>
      </TabsList>
      <TabsContent value="links" forceMount className="data-[state=inactive]:hidden">
        <AddRecipesLinks initialText={initialText} />
      </TabsContent>
      <TabsContent value="manual" forceMount className="data-[state=inactive]:hidden">
        <CustomRecipeForm boards={boards} canPublish={canPublish} />
      </TabsContent>
    </Tabs>
  );
}
