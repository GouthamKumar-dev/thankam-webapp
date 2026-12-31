import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('naming_plan', Path(__file__).with_name('phase-3b1-naming.py'))
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)

class NamingPlanTests(unittest.TestCase):
    def test_missing_stale_collision_and_duplicate_are_blocked(self):
        source = [{'itemId':'one','originalName':'Old','originalCategory':'Food > General'}]
        inventory = [{'id':'one','name':'Changed','categoryId':'c','categoryPath':'Food > General','_count':{'menuItems':0,'quotationItems':0}}, {'id':'two','name':'New','categoryId':'c','categoryPath':'Food > General','_count':{'menuItems':0,'quotationItems':0}}]
        plan = [{'itemId':'one','existingName':'Old','categoryId':'c','categoryPath':'Food > General','proposedDisplayName':'New','proposedAliases':'Old','duplicateGroup':'D1','savedMenuReferences':0,'quotationReferences':0,'reviewStatus':'PENDING'}]
        result = module.validate(plan, source, inventory)
        findings = next(row['findings'] for row in result if isinstance(row, dict) and 'STALE_SOURCE_NAME' in row['findings'])
        for expected in ['STALE_SOURCE_NAME','NAME_COLLISION','DUPLICATE_DEPENDENT_BLOCKED','PENDING_BUSINESS_REVIEW']: self.assertIn(expected, findings)
        self.assertTrue(any('missing' in row for row in module.validate(plan, source, []) if isinstance(row,str)))

    def test_repeated_plan_is_flagged_and_no_mutation_occurs(self):
        inventory = [{'id':'one','name':'New','categoryId':'c','categoryPath':'Food > General','_count':{'menuItems':0,'quotationItems':0}}]
        source = [{'itemId':'one','originalName':'Old','originalCategory':'Food > General'}]
        row = {'itemId':'one','existingName':'Old','categoryId':'c','categoryPath':'Food > General','proposedDisplayName':'New','proposedAliases':'Old','duplicateGroup':'','savedMenuReferences':0,'quotationReferences':0,'reviewStatus':'APPROVED'}
        before = repr(inventory)
        self.assertIn('ALREADY_APPLIED_REVIEW', module.validate([row], source, inventory)[-1]['findings'])
        self.assertEqual(repr(inventory), before)

    def test_category_reference_and_alias_conflicts_are_detected(self):
        inventory = [{'id':'one','name':'Old','categoryId':'new-category','categoryPath':'Food > General','_count':{'menuItems':1,'quotationItems':0}}]
        source = [{'itemId':'one','originalName':'Old','originalCategory':'Food > General','duplicateGroup':'D5'}]
        row = {'itemId':'one','existingName':'Old','categoryId':'old-category','categoryPath':'Food > General','proposedDisplayName':'New','proposedAliases':'Alias | alias','duplicateGroup':'','savedMenuReferences':0,'quotationReferences':0,'reviewStatus':'APPROVED'}
        findings = module.validate([row], source, inventory)[-1]['findings']
        for expected in ['CATEGORY_ID_CHANGED_OR_UNVERIFIED','REFERENCE_COUNTS_CHANGED','DUPLICATE_ALIASES','DUPLICATE_DEPENDENT_BLOCKED']: self.assertIn(expected, findings)

    def test_proposed_same_category_name_collisions_are_flagged(self):
        base = {'categoryId':'c','categoryPath':'Food > General','proposedDisplayName':'New','proposedAliases':'','duplicateGroup':'','savedMenuReferences':0,'quotationReferences':0,'reviewStatus':'PENDING'}
        plan = [dict(base, itemId='one', existingName='One'), dict(base, itemId='two', existingName='Two')]
        source = [{'itemId':'one','originalName':'One','originalCategory':'Food > General'}, {'itemId':'two','originalName':'Two','originalCategory':'Food > General'}]
        inventory = [{'id':r['itemId'],'name':r['existingName'],'categoryId':'c','categoryPath':'Food > General','_count':{'menuItems':0,'quotationItems':0}} for r in plan]
        self.assertTrue(all('PROPOSED_NAME_COLLISION' in row['findings'] for row in module.validate(plan, source, inventory) if isinstance(row,dict)))

if __name__ == '__main__': unittest.main()
